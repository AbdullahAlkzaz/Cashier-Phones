import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  deviceRenameSchema,
  idParamSchema,
  loginSchema,
  ownerLoginSchema,
  ownerPinSetSchema,
  pairDeviceRequestSchema,
  pairingCodeCreateSchema,
  permissionsUpdateSchema,
  authUnlockSchema,
  resetPinSchema,
  userCreateSchema,
  userUpdateSchema,
  toAsciiDigits,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { PERMISSION_CATALOG } from "@cashier/shared";
import { OwnerSessions } from "../auth/ownerSession.js";
import { requestAuth, requestActor, type RequestContext } from "../auth/requestContext.js";
import type { ServerProofThrottle } from "../services/serverProofThrottle.js";
import { clientKey } from "../auth/tunnel.js";
import { Errors } from "../errors.js";
import * as authService from "../services/authService.js";
import { audit } from "../services/auditService.js";
import { DevicesService } from "../services/devicesService.js";
import { DeviceLoginGuard } from "../services/deviceLoginGuard.js";
import { PermissionsService } from "../services/permissionsService.js";
import { UserSessions } from "../services/userSessionsService.js";
import { UsersService } from "../services/usersService.js";
import { pinInUse } from "../services/pinService.js";
import { RemoteLoginGuard } from "../services/remoteLoginGuard.js";
import {
  buildPairUrl,
  getServerInfo,
} from "../services/serverInfoService.js";
import {
  findOwnerUser,
  listActiveUsers,
  listAllUsers,
  type SessionRow,
  type UserRow,
} from "../repositories/authRepository.js";

type Guard = (req: FastifyRequest) => Promise<void>;

const serverProofSchema = z.object({
  nonce: z.string().regex(/^[0-9a-f]{32,64}$/),
  hint: z.string().regex(/^[0-9a-f]{64}$/),
});

export interface AuthRouteDeps {
  db: Db;
  ownerSessions: OwnerSessions;
  staffSessions: UserSessions;
  devices: DevicesService;
  context: RequestContext;
  requireOwner: Guard;
  deviceName: (req: FastifyRequest) => string | undefined;
  authClock?: () => number;
  /** The LAN base URL this server is reachable on, when known. */
  lanUrl?: string;
  /** Actual tailscale URL only while listener is running; undefined otherwise. */
  getTailscaleUrl?: () => string | undefined;
  /** Throttle for server-proof on remote-classified requests. */
  serverProofThrottle?: ServerProofThrottle;
}

const header = (req: FastifyRequest, name: string): string | undefined => {
  const value = req.headers[name];
  return typeof value === "string" ? value : undefined;
};

/** New routes only. Existing routes and guards are not touched here. */
export function registerAuthRoutes(app: FastifyInstance, deps: AuthRouteDeps): void {
  const { db, ownerSessions, staffSessions, context, requireOwner, deviceName, lanUrl, getTailscaleUrl, serverProofThrottle } = deps;
  const clock = deps.authClock ?? Date.now;
  const users = new UsersService(db, clock);
  const devices = deps.devices;
  const permissions = new PermissionsService(db);
  const loginGuard = new DeviceLoginGuard(clock);
  // Remote login guard (flagged by isRemoteOwnerOnlyActive at call sites only).
  // Device key: 5 failures / 5 min lock. IP key: 30 failures / 5 min lock (higher, separate).
  // In-memory; resets on restart. Keys never derived from headers.
  const remoteDeviceLoginGuard = new RemoteLoginGuard(clock, 5, 5 * 60 * 1000);
  const remoteIpLoginGuard = new RemoteLoginGuard(clock, 30, 5 * 60 * 1000);
  const P = "/api/v1";

  const remoteSocketKey = (req: FastifyRequest): string => {
    const addr = req.socket.remoteAddress;
    return `remote:owner:ip:${addr && addr.trim() !== "" ? addr : "unknown"}`;
  };
  const remoteDeviceKey = (deviceId: number | undefined): string | null =>
    typeof deviceId === "number" ? `remote:owner:device:${deviceId}` : null;

  const remoteLoginLockedFor = (req: FastifyRequest, deviceId: number | undefined): number => {
    const ipWait = remoteIpLoginGuard.lockedFor(remoteSocketKey(req));
    const dk = remoteDeviceKey(deviceId);
    const deviceWait = dk ? remoteDeviceLoginGuard.lockedFor(dk) : 0;
    return Math.max(ipWait, deviceWait);
  };
  const recordRemoteLoginFailure = (req: FastifyRequest, deviceId: number | undefined) => {
    const ip = remoteIpLoginGuard.recordFailure(remoteSocketKey(req));
    const dk = remoteDeviceKey(deviceId);
    const device = dk ? remoteDeviceLoginGuard.recordFailure(dk) : { locked: false, remaining: 999 };
    return { locked: ip.locked || device.locked };
  };
  const recordRemoteLoginSuccess = (req: FastifyRequest, deviceId: number | undefined) => {
    remoteIpLoginGuard.recordSuccess(remoteSocketKey(req));
    const dk = remoteDeviceKey(deviceId);
    if (dk) remoteDeviceLoginGuard.recordSuccess(dk);
  };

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

  /** New owner sessions carry the owner id; legacy NULL sessions still count as owner. */
  const isOwnerSessionRow = (session: SessionRow): boolean => {
    const owner = findOwnerUser(db);
    return session.user_id === null || session.user_id === owner?.id;
  };

  /** PIN المالك وكلمة سر المالك يتشاركان منع المحاولات نفسه لمدة دقيقة. */
  const verifyOwner = async (
    req: FastifyRequest,
    value: string,
    mode: "pin" | "password",
    failedAction: string,
  ): Promise<void> => {
    const client = clientKey(req);
    const wait = ownerSessions.lockedFor(client);
    if (wait) throw Errors.locked(wait);
    if (!(await authService.verifyOwnerCredential(db, value, mode))) {
      const failure = ownerSessions.recordFailure(client);
      audit(db, { action: failedAction, deviceName: deviceName(req) });
      throw Errors.badPassword(failure.remaining);
    }
    ownerSessions.recordSuccess(client);
  };

  const ownerSession = (req: FastifyRequest, deviceId: number) => {
    const ownerUser = findOwnerUser(db);
    if (!ownerUser) throw Errors.ownerNotFound();
    const owner = ownerSessions.create();
    const session = staffSessions.create(ownerUser.id, deviceId);
    audit(db, {
      action: "owner.login",
      deviceName: deviceName(req),
      userId: ownerUser.id,
      deviceId,
    });
    return {
      owner_token: owner.token,
      session_token: session.token,
      expires_in: owner.expiresInSec,
      session_expires_in: session.expires_in,
      user: { id: ownerUser.id, name: ownerUser.name, role: ownerUser.role },
    };
  };

  const staffSession = (req: FastifyRequest, user: UserRow, deviceId: number) => {
    const session = staffSessions.create(user.id, deviceId);
    audit(db, {
      action: "auth.login",
      entity: "user",
      entityId: user.id,
      userId: user.id,
      deviceId,
      deviceName: deviceName(req),
    });
    return {
      session_token: session.token,
      expires_in: session.expires_in,
      user: { id: user.id, name: user.name, role: user.role },
    };
  };

  /** Owner PIN first, then password; the existing per-IP password limit stays. */
  const verifyOwnerSecret = async (
    req: FastifyRequest,
    secret: string,
    deviceId: number,
    failedAction: string,
  ): Promise<void> => {
    const client = clientKey(req);
    const digits = toAsciiDigits(secret);
    if (/^\d{4,6}$/.test(digits) && (await authService.verifyOwnerPin(db, digits))) {
      loginGuard.recordSuccess(deviceId);
      ownerSessions.recordSuccess(client);
      return;
    }
    const ipWait = ownerSessions.lockedFor(client);
    if (ipWait) throw Errors.locked(ipWait);
    if (!(await authService.verifyOwnerPassword(db, secret))) {
      const deviceResult = loginGuard.recordFailure(deviceId);
      const ownerResult = ownerSessions.recordFailure(client);
      audit(db, { action: failedAction, deviceName: deviceName(req), deviceId });
      if (deviceResult.locked || ownerResult.locked) throw Errors.locked(60);
      throw Errors.badSecret(deviceResult.remaining);
    }
    loginGuard.recordSuccess(deviceId);
    ownerSessions.recordSuccess(client);
  };

  /** One field for everyone: 4–6 digits are PINs; anything else is the owner password. */
  const loginWithSecret = async (
    req: FastifyRequest,
    secret: string,
    deviceId: number,
  ) => {
    const wait = loginGuard.lockedFor(deviceId);
    if (wait) throw Errors.locked(wait);

    const remoteOwnerOnly = context.isRemoteOwnerOnlyActive(req);
    const digits = toAsciiDigits(secret);
    const isPin = /^\d{4,6}$/.test(digits);

    if (remoteOwnerOnly) {
      // Remote (flagged): owner password only. Unified failure response (no role/mode hint).
      // Keys: device+owner (verified paired deviceId) and separate higher IP(socket) limit.
      const remoteWait = remoteLoginLockedFor(req, deviceId);
      if (remoteWait) {
        audit(db, {
          action: "remote.rate_limited",
          deviceName: deviceName(req),
          deviceId,
          after: { source: "remote", reason: "locked", device_key: true, ip_key: true },
        });
        throw Errors.locked(remoteWait);
      }

      if (isPin) {
        const remoteFailure = recordRemoteLoginFailure(req, deviceId);
        const deviceResult = loginGuard.recordFailure(deviceId);
        audit(db, {
          action: "remote.login_failed",
          deviceName: deviceName(req),
          deviceId,
          after: { source: "remote", reason: "pin_not_allowed_on_remote" },
        });
        audit(db, { action: "auth.login_failed", deviceName: deviceName(req), deviceId });
        if (remoteFailure.locked || deviceResult.locked) {
          audit(db, {
            action: "remote.rate_limited",
            deviceName: deviceName(req),
            deviceId,
            after: { source: "remote", reason: "pin_not_allowed_on_remote" },
          });
          throw Errors.locked(remoteFailure.locked ? 300 : 60);
        }
        throw Errors.badLogin();
      }

      const client = clientKey(req);
      const ipWait = ownerSessions.lockedFor(client);
      if (ipWait) throw Errors.locked(ipWait);

      if (!(await authService.verifyOwnerPassword(db, secret))) {
        const remoteFailure = recordRemoteLoginFailure(req, deviceId);
        const deviceResult = loginGuard.recordFailure(deviceId);
        const ownerResult = ownerSessions.recordFailure(client);
        audit(db, {
          action: "remote.login_failed",
          deviceName: deviceName(req),
          deviceId,
          after: { source: "remote", reason: "bad_password" },
        });
        audit(db, { action: "auth.login_failed", deviceName: deviceName(req), deviceId });
        if (remoteFailure.locked || deviceResult.locked || ownerResult.locked) {
          audit(db, {
            action: "remote.rate_limited",
            deviceName: deviceName(req),
            deviceId,
            after: { source: "remote", reason: "bad_password" },
          });
          throw Errors.locked(remoteFailure.locked ? 300 : 60);
        }
        throw Errors.badLogin();
      }

      recordRemoteLoginSuccess(req, deviceId);
      loginGuard.recordSuccess(deviceId);
      ownerSessions.recordSuccess(client);
      const result = ownerSession(req, deviceId);
      audit(db, {
        action: "remote.login_success",
        deviceName: deviceName(req),
        deviceId,
        userId: result.user.id,
        after: { source: "remote" },
      });
      return result;
    }

    if (isPin) {
      if (await authService.verifyOwnerPin(db, digits)) {
        loginGuard.recordSuccess(deviceId);
        ownerSessions.recordSuccess(clientKey(req));
        return ownerSession(req, deviceId);
      }
      for (const user of listActiveUsers(db)) {
        if (!(await users.verifyPin(user, digits))) continue;
        loginGuard.recordSuccess(deviceId);
        users.recordSuccess(user);
        return staffSession(req, user, deviceId);
      }
    }
    await verifyOwnerSecret(req, secret, deviceId, "auth.login_failed");
    return ownerSession(req, deviceId);
  };

  /** Public identity: lets a fresh client discover the server before pairing. Nothing else leaks. */
  const serverProofAudit = new Map<string, number>();
  const SERVER_PROOF_AUDIT_WINDOW_MS = 30_000;
  app.post(`${P}/server-proof`, async (req) => {
    // Throttle only remote-classified requests when remote-owner-only mode is active.
    // No behavioral change on LAN, and no change at all when CASHIER_REMOTE_OWNER_ONLY is off.
    if (serverProofThrottle && context.isRemoteOwnerOnlyActive(req)) {
      const { limited } = serverProofThrottle.check("remote", req.socket.remoteAddress);
      if (limited) {
        const key = "server-proof:rate-limited";
        const now = Date.now();
        const last = serverProofAudit.get(key) ?? 0;
        if (now - last >= SERVER_PROOF_AUDIT_WINDOW_MS) {
          serverProofAudit.set(key, now);
          audit(db, {
            action: "remote.rate_limited",
            deviceName: deviceName(req),
            ...requestActor(req),
            after: { path: "/api/v1/server-proof", source: "remote" },
          });
        }
        throw Errors.rateLimited();
      }
    }
    const { nonce, hint } = serverProofSchema.parse(req.body);
    const proof = devices.proveIdentity(nonce, hint);
    if (!proof) throw Errors.deviceNotFound();
    return { proof };
  });

  app.get(`${P}/server-info`, async () => {
    const info = getServerInfo(db, lanUrl);
    return { server_id: info.server_id, name: info.name };
  });

  /** Full connection info for an already paired device (LAN and remote URLs). */
  app.get(`${P}/connection-info`, async (req) => {
    context.resolveDevice(req, true);
    const info = getServerInfo(db, lanUrl);
    const tailscaleUrl = getTailscaleUrl?.();
    return tailscaleUrl ? { ...info, tailscale_url: tailscaleUrl } : info;
  });

  app.post(`${P}/devices/pair`, async (req, reply) => {
    const body = pairDeviceRequestSchema.parse(req.body);
    const result = devices.pair(
      { code: body.code, name: body.name, lanKey: body.lan_key },
      authService.lanKeyMatches(db, body.lan_key),
      meta(req),
      clientKey(req),
    );
    return reply.status(201).send({ ...result, server: getServerInfo(db, lanUrl) });
  });

  app.post(`${P}/auth/login`, async (req) => {
    const { secret } = loginSchema.parse(req.body);
    const device = context.resolveDevice(req, true)!;
    return loginWithSecret(req, secret, device.id);
  });

  /** Compatibility alias; both shapes go through the same single-field logic. */
  app.post(`${P}/auth/owner-login`, async (req) => {
    const { pin, password } = ownerLoginSchema.parse(req.body);
    const device = context.resolveDevice(req, true)!;
    return loginWithSecret(req, (pin ?? password)!, device.id);
  });

  /** Setting/changing the owner PIN needs a live owner session AND the current password. */
  app.post(`${P}/auth/owner-pin`, { preHandler: requireOwner }, async (req) => {
    const { pin, current_password } = ownerPinSetSchema.parse(req.body);
    const { session } = sessionContext(req);
    if (!isOwnerSessionRow(session)) throw Errors.ownerRequired();
    if (await pinInUse(db, pin, { skipOwner: true })) throw Errors.pinInUse();
    await verifyOwner(req, current_password, "password", "owner.pin_change_failed");
    await authService.setOwnerPin(db, pin);
    audit(db, {
      action: "owner.pin_changed",
      deviceName: deviceName(req),
      userId: session.user_id,
      deviceId: session.device_id,
      after: { owner_pin_set: true },
    });
    return { ok: true, pin_set: true };
  });

  app.post(`${P}/auth/lock`, async (req) => {
    const { token } = sessionContext(req);
    staffSessions.lock(token);
    return { ok: true };
  });

  app.post(`${P}/auth/unlock`, async (req) => {
    const { token, session } = sessionContext(req, true);
    const { secret } = authUnlockSchema.parse(req.body);
    const guardWait = loginGuard.lockedFor(session.device_id);
    if (guardWait) throw Errors.locked(guardWait);

    const remoteOwnerOnly = context.isRemoteOwnerOnlyActive(req);

    if (isOwnerSessionRow(session)) {
      if (remoteOwnerOnly) {
        const remoteWait = remoteLoginLockedFor(req, session.device_id);
        if (remoteWait) {
          audit(db, {
            action: "remote.rate_limited",
            deviceName: deviceName(req),
            deviceId: session.device_id,
            after: { source: "remote", reason: "locked" },
          });
          throw Errors.locked(remoteWait);
        }
        const digits = toAsciiDigits(secret);
        if (/^\d{4,6}$/.test(digits)) {
          const remoteFailure = recordRemoteLoginFailure(req, session.device_id);
          audit(db, {
            action: "remote.login_failed",
            deviceName: deviceName(req),
            deviceId: session.device_id,
            after: { source: "remote", reason: "pin_not_allowed_on_remote", action: "unlock" },
          });
          if (remoteFailure.locked) {
            audit(db, { action: "remote.rate_limited", deviceName: deviceName(req), deviceId: session.device_id, after: { source: "remote", reason: "pin_not_allowed_on_remote" } });
            throw Errors.locked(300);
          }
          throw Errors.badLogin();
        }
      }
      try {
        await verifyOwnerSecret(req, secret, session.device_id, "auth.unlock_failed");
      } catch (err) {
        if (remoteOwnerOnly && err instanceof Error && (err as any).code === "BAD_SECRET") {
          recordRemoteLoginFailure(req, session.device_id);
          audit(db, { action: "remote.login_failed", deviceName: deviceName(req), deviceId: session.device_id, after: { source: "remote", reason: "bad_password", action: "unlock" } });
          throw Errors.badLogin();
        }
        if (remoteOwnerOnly && err instanceof Error && (err as any).code === "LOCKED") {
          throw err;
        }
        throw err;
      }
      if (remoteOwnerOnly) {
        recordRemoteLoginSuccess(req, session.device_id);
        audit(db, {
          action: "remote.login_success",
          deviceName: deviceName(req),
          deviceId: session.device_id,
          after: { source: "remote", reason: "unlock" },
        });
      }
      staffSessions.unlock(token);
      return { ok: true };
    }

    // Only the PIN of the user who owns this session can unlock it.
    if (session.user_id === null) throw Errors.sessionInvalid();
    const user = users.findById(session.user_id);
    if (!user.is_active) throw Errors.userInactive();
    const userWait = users.lockRemaining(user);
    const deviceWait = staffSessions.lockedForDevice(user.id, session.device_id);
    if (userWait) throw Errors.locked(userWait);
    if (deviceWait) throw Errors.locked(deviceWait);

    const digits = toAsciiDigits(secret);
    if (!/^\d{4,6}$/.test(digits) || !(await users.verifyPin(user, digits))) {
      const userResult = users.recordFailure(user);
      const deviceResult = staffSessions.recordDeviceFailure(
        user.id,
        session.device_id,
      );
      const guardResult = loginGuard.recordFailure(session.device_id);
      audit(db, {
        action: "auth.unlock_failed",
        entity: "user",
        entityId: user.id,
        userId: user.id,
        deviceId: session.device_id,
        deviceName: deviceName(req),
      });
      if (userResult.locked || deviceResult.locked || guardResult.locked)
        throw Errors.locked(60);
      throw Errors.badSecret(userResult.remaining);
    }
    users.recordSuccess(user);
    staffSessions.recordDeviceSuccess(user.id, session.device_id);
    loginGuard.recordSuccess(session.device_id);
    staffSessions.unlock(token);
    return { ok: true };
  });

  app.post(`${P}/auth/logout`, async (req) => {
    const { token } = sessionContext(req);
    staffSessions.end(token);
    return { ok: true };
  });

  app.get(`${P}/auth/me`, async (req) => {
    const ctx = requestAuth(req) ?? context.resolve(req);
    // A device without a session still needs to be known (local PC vs unpaired PC).
    const currentDevice = ctx?.device ?? context.resolveDevice(req, false) ?? null;
    let user: { id: number; name: string; role: string } | null = null;
    if (ctx?.isOwnerSession) {
      const owner = findOwnerUser(db);
      if (owner) user = { id: owner.id, name: owner.name, role: owner.role };
    } else if (ctx?.userId !== null && ctx?.userId !== undefined) {
      const row = users.findById(ctx.userId);
      user = { id: row.id, name: row.name, role: row.role };
    }
    return {
      user,
      device: currentDevice
        ? {
            id: currentDevice.id,
            name: currentDevice.name,
            kind: currentDevice.kind,
          }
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

  app.get(`${P}/users`, { preHandler: requireOwner }, async () => listAllUsers(db));

  app.post(`${P}/users`, { preHandler: requireOwner }, async (req, reply) => {
    const body = userCreateSchema.parse(req.body);
    const created = await users.create(body, meta(req));
    return reply.status(201).send(created);
  });

  app.patch(`${P}/users/:id`, { preHandler: requireOwner }, async (req) => {
    const { id } = idParamSchema.parse(req.params);
    const body = userUpdateSchema.parse(req.body);
    return users.update(
      id,
      { name: body.name, role: body.role, isActive: body.is_active },
      meta(req),
    );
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
      const info = getServerInfo(db, lanUrl);
      return reply.status(201).send({
        ...result,
        server_id: info.server_id,
        lan_url: info.lan_url,
        remote_url: info.remote_url,
        pair_url: buildPairUrl(info, result.code),
        server_time: new Date(clock()).toISOString(),
      });
    },
  );

  app.get(`${P}/devices`, { preHandler: requireOwner }, async (req) => {
    audit(db, { action: "devices.list", deviceName: deviceName(req) });
    return devices.list(requestActor(req).deviceId);
  });

  app.patch(
    `${P}/devices/:id`,
    { preHandler: requireOwner },
    async (req) => {
      const { id } = idParamSchema.parse(req.params);
      const { name } = deviceRenameSchema.parse(req.body);
      return devices.rename(id, name, meta(req));
    },
  );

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
