import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  idParamSchema,
  loginSchema,
  ownerLoginSchema,
  pairDeviceSchema,
  pairingCodeCreateSchema,
  permissionsUpdateSchema,
  pinUnlockSchema,
  resetPinSchema,
  userCreateSchema,
  userUpdateSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { PERMISSION_CATALOG } from "@cashier/shared";
import { OwnerSessions } from "../auth/ownerSession.js";
import { requestAuth, requestActor, type RequestContext } from "../auth/requestContext.js";
import { Errors } from "../errors.js";
import * as authService from "../services/authService.js";
import { audit } from "../services/auditService.js";
import { DevicesService } from "../services/devicesService.js";
import { loginWithPin } from "../services/staffLoginService.js";
import { PermissionsService } from "../services/permissionsService.js";
import { UserSessions } from "../services/userSessionsService.js";
import { UsersService } from "../services/usersService.js";

type Guard = (req: FastifyRequest) => Promise<void>;

export interface AuthRouteDeps {
  db: Db;
  ownerSessions: OwnerSessions;
  staffSessions: UserSessions;
  devices: DevicesService;
  context: RequestContext;
  requireOwner: Guard;
  deviceName: (req: FastifyRequest) => string | undefined;
  authClock?: () => number;
}

const header = (req: FastifyRequest, name: string): string | undefined => {
  const value = req.headers[name];
  return typeof value === "string" ? value : undefined;
};

/** New routes only. Existing routes and guards are not touched here. */
export function registerAuthRoutes(app: FastifyInstance, deps: AuthRouteDeps): void {
  const { db, ownerSessions, staffSessions, context, requireOwner, deviceName } = deps;
  const clock = deps.authClock ?? Date.now;
  const users = new UsersService(db, clock);
  const devices = deps.devices;
  const permissions = new PermissionsService(db);
  const P = "/api/v1";

  /** Actor metadata comes from the request context; absent sessions stay NULL. */
  const meta = (req: FastifyRequest) => ({
    deviceName: deviceName(req),
    ...requestActor(req),
  });
  const sessionContext = (
    req: FastifyRequest,
    allowLocked = false,
  ): { token: string; session: ReturnType<UserSessions["resolve"]> } => {
    const token = header(req, "x-session-token");
    if (!token) throw Errors.sessionInvalid();
    const device = context.resolveDevice(req, true)!;
    const session = staffSessions.resolve(token, device.id, { allowLocked });
    return { token, session };
  };

  app.post(`${P}/devices/pair`, async (req, reply) => {
    const body = pairDeviceSchema.parse(req.body);
    const result = devices.pair(
      { code: body.code, name: body.name, lanKey: body.lan_key },
      authService.lanKeyMatches(db, body.lan_key),
      meta(req),
      req.ip,
    );
    return reply.status(201).send(result);
  });

  app.post(`${P}/auth/login`, async (req) => {
    const body = loginSchema.parse(req.body);
    const device = context.resolveDevice(req, true)!;
    return loginWithPin(
      db,
      users,
      staffSessions,
      { userId: body.user_id, pin: body.pin, deviceId: device.id },
      meta(req),
    );
  });

  app.post(`${P}/auth/owner-login`, async (req) => {
    const { password } = ownerLoginSchema.parse(req.body);
    const client = req.ip;
    const wait = ownerSessions.lockedFor(client);
    if (wait) throw Errors.locked(wait);
    if (!(await authService.verifyOwnerPassword(db, password))) {
      const failure = ownerSessions.recordFailure(client);
      audit(db, { action: "owner.unlock_failed", deviceName: deviceName(req) });
      throw Errors.badPassword(failure.remaining);
    }
    ownerSessions.recordSuccess(client);
    const device = context.resolveDevice(req, true)!;
    const owner = ownerSessions.create();
    const session = staffSessions.create(null, device.id);
    audit(db, {
      action: "owner.login",
      deviceName: deviceName(req),
      userId: null,
      deviceId: device.id,
    });
    return {
      owner_token: owner.token,
      session_token: session.token,
      expires_in: owner.expiresInSec,
      session_expires_in: session.expires_in,
    };
  });

  app.post(`${P}/auth/lock`, async (req) => {
    const { token } = sessionContext(req);
    staffSessions.lock(token);
    return { ok: true };
  });

  app.post(`${P}/auth/unlock`, async (req) => {
    const { pin } = pinUnlockSchema.parse(req.body);
    const { token, session } = sessionContext(req, true);

    if (session.user_id === null) {
      const client = req.ip;
      const wait = ownerSessions.lockedFor(client);
      if (wait) throw Errors.locked(wait);
      if (!(await authService.verifyOwnerPassword(db, pin))) {
        const failure = ownerSessions.recordFailure(client);
        audit(db, { action: "auth.unlock_failed", deviceName: deviceName(req) });
        throw Errors.badPassword(failure.remaining);
      }
      ownerSessions.recordSuccess(client);
      staffSessions.unlock(token);
      return { ok: true };
    }

    const user = users.findById(session.user_id);
    if (!user.is_active) throw Errors.userInactive();
    const userWait = users.lockRemaining(user);
    const deviceWait = staffSessions.lockedForDevice(user.id, session.device_id);
    if (userWait) throw Errors.locked(userWait);
    if (deviceWait) throw Errors.locked(deviceWait);

    if (!(await users.verifyPin(user, pin))) {
      const userResult = users.recordFailure(user);
      const deviceResult = staffSessions.recordDeviceFailure(
        user.id,
        session.device_id,
      );
      audit(db, {
        action: "auth.unlock_failed",
        entity: "user",
        entityId: user.id,
        userId: user.id,
        deviceId: session.device_id,
        deviceName: deviceName(req),
      });
      if (userResult.locked || deviceResult.locked) throw Errors.locked(60);
      throw Errors.badPin(userResult.remaining);
    }
    users.recordSuccess(user);
    staffSessions.recordDeviceSuccess(user.id, session.device_id);
    staffSessions.unlock(token);
    return { ok: true };
  });

  app.post(`${P}/auth/logout`, async (req) => {
    const { token } = sessionContext(req);
    staffSessions.end(token);
    return { ok: true };
  });

  app.get(`${P}/auth/users`, async () => users.list());

  app.get(`${P}/auth/me`, async (req) => {
    const ctx = requestAuth(req) ?? context.resolve(req);
    let user: { id: number; name: string; role: string } | null = null;
    if (ctx?.isOwnerSession) user = { id: 0, name: "المالك", role: "owner" };
    else if (ctx?.userId !== null && ctx?.userId !== undefined) {
      const row = users.findById(ctx.userId);
      user = { id: row.id, name: row.name, role: row.role };
    }
    return {
      user,
      device: ctx?.device
        ? { id: ctx.device.id, name: ctx.device.name, kind: ctx.device.kind }
        : null,
      permissions: ctx
        ? ctx.isOwnerSession
          ? [...PERMISSION_CATALOG]
          : ctx.permissions
        : [],
      is_owner: Boolean(ctx?.isOwnerSession),
      auto_lock_minutes: authService.autoLockMs(db) / 60_000,
    };
  });

  app.post(`${P}/users`, { preHandler: requireOwner }, async (req, reply) => {
    const body = userCreateSchema.parse(req.body);
    const created = await users.create(body, meta(req));
    return reply.status(201).send(created);
  });

  app.patch(`${P}/users/:id`, { preHandler: requireOwner }, async (req) => {
    const { id } = idParamSchema.parse(req.params);
    const body = userUpdateSchema.parse(req.body);
    return users.update(id, body, meta(req));
  });

  app.post(
    `${P}/users/:id/reset-pin`,
    { preHandler: requireOwner },
    async (req) => {
      const { id } = idParamSchema.parse(req.params);
      const { pin } = resetPinSchema.parse(req.body);
      return users.resetPin(id, pin, meta(req));
    },
  );

  app.post(
    `${P}/pairing-codes`,
    { preHandler: requireOwner },
    async (req, reply) => {
      const body = pairingCodeCreateSchema.parse(req.body);
      const result = devices.createPairingCode(
        body.kind,
        meta(req),
      );
      return reply.status(201).send(result);
    },
  );

  app.get(`${P}/devices`, { preHandler: requireOwner }, async (req) => {
    audit(db, { action: "devices.list", deviceName: deviceName(req) });
    return devices.list();
  });

  app.post(
    `${P}/devices/:id/revoke`,
    { preHandler: requireOwner },
    async (req) => {
      const { id } = idParamSchema.parse(req.params);
      return devices.revoke(id, meta(req));
    },
  );

  app.get(
    `${P}/users/:id/permissions`,
    { preHandler: requireOwner },
    async (req) => {
      const { id } = idParamSchema.parse(req.params);
      const result = permissions.list(id);
      audit(db, {
        action: "permissions.read",
        entity: "user",
        entityId: id,
        ...meta(req),
      });
      return result;
    },
  );

  app.put(
    `${P}/users/:id/permissions`,
    { preHandler: requireOwner },
    async (req) => {
      const { id } = idParamSchema.parse(req.params);
      const body = permissionsUpdateSchema.parse(req.body);
      return permissions.replace(id, body.permissions, meta(req));
    },
  );

  app.post(
    `${P}/users/:id/apply-template`,
    { preHandler: requireOwner },
    async (req) => {
      const { id } = idParamSchema.parse(req.params);
      return permissions.applyTemplate(id, meta(req));
    },
  );

  app.get(`${P}/permissions/catalog`, { preHandler: requireOwner }, async (req) => {
    const result = permissions.catalog();
    audit(db, {
      action: "permissions.catalog_read",
      ...meta(req),
    });
    return result;
  });
}
