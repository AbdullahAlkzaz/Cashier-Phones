import type { FastifyRequest } from "fastify";
import { OWNER_ONLY_SET, PERMISSION_CATALOG, can } from "@cashier/shared";
import { Errors } from "../errors.js";
import { listUserPermissions, ownerUserId } from "../repositories/authRepository.js";
import type { DeviceRow } from "../repositories/authRepository.js";
import type { Db } from "../db/index.js";
import { getSetting } from "../services/settingsService.js";
import type { DevicesService } from "../services/devicesService.js";
import type { UserSessions } from "../services/userSessionsService.js";
import type { OwnerSessions } from "./ownerSession.js";
import { PUBLIC, type RoutePermission } from "./routePermissions.js";
import {
  classifyRequestSource,
  type ListenerSource,
  type RequestSource,
} from "./tunnel.js";

export interface Actor {
  userId: number | null;
  deviceId: number | null;
}

export interface AuthContext extends Actor {
  device: DeviceRow | null;
  /** Owner-login session (new owner id or legacy NULL) or a valid legacy owner token. */
  isOwnerSession: boolean;
  /** The session row itself is an owner session, regardless of an attached owner token. */
  sessionIsOwner: boolean;
  /** A staff session carrying a valid legacy owner token. */
  elevated: boolean;
  permissions: string[];
}

export function isAuthEnforced(db: Db): boolean {
  return getSetting(db, "auth_enforced") === "1";
}

const contexts = new WeakMap<FastifyRequest, AuthContext>();
const sources = new WeakMap<FastifyRequest, RequestSource>();

export function setRequestAuth(req: FastifyRequest, ctx: AuthContext): void {
  contexts.set(req, ctx);
}

export function requestAuth(req: FastifyRequest): AuthContext | undefined {
  return contexts.get(req);
}

export function setRequestSource(req: FastifyRequest, source: RequestSource): void {
  sources.set(req, source);
}

export function requestSource(req: FastifyRequest): RequestSource {
  return sources.get(req) ?? "lan";
}

/** Actor columns for a request; nulls when no session was resolved. */
export function requestActor(req: FastifyRequest): Actor {
  const ctx = contexts.get(req);
  return { userId: ctx?.userId ?? null, deviceId: ctx?.deviceId ?? null };
}

export function canWithContext(ctx: AuthContext, permission: RoutePermission): boolean {
  if (permission === PUBLIC) return true;
  if (ctx.isOwnerSession) return true;
  // Even a valid legacy owner token cannot grant these to a staff user.
  if (OWNER_ONLY_SET.has(permission)) return false;
  if (ctx.elevated) return true;
  return can(ctx.permissions, permission);
}

const header = (req: FastifyRequest, name: string): string | undefined => {
  const value = req.headers[name];
  return typeof value === "string" ? value : undefined;
};

export interface RequestContextDeps {
  db: Db;
  ownerSessions: OwnerSessions;
  staffSessions: UserSessions;
  devices: DevicesService;
  localSetupToken?: string;
  isLoopback: (ip: string) => boolean;
  hasLocalToken: (req: FastifyRequest, token?: string) => boolean;
  /** Actual LAN listener(s) the server is bound to (for fail-closed classification). */
  lanListeners?: Array<Pick<ListenerSource, "host" | "port">>;
  /** Tailscale listener(s); mutable so runtime retry can update after startup. */
  tailscaleListeners?: Array<Pick<ListenerSource, "host" | "port">>;
  /** Phase 2: enforce owner-only policy on tailscale-classified requests. */
  remoteOwnerOnlyEnabled?: boolean;
}

/**
 * Resolves device -> session -> effective permissions. With auth enforcement off it
 * is still used to fill actor columns whenever a valid session is present; invalid
 * headers are ignored there so today's behaviour is unchanged.
 */
export class RequestContext {
  constructor(readonly deps: RequestContextDeps) {}

  source(req: FastifyRequest): RequestSource {
    const source = classifyRequestSource(req, {
      lanListeners: this.deps.lanListeners ?? [],
      tailscaleListeners: this.deps.tailscaleListeners ?? [],
    });
    setRequestSource(req, source);
    return source;
  }

  isRemoteOwnerOnlyActive(req: FastifyRequest): boolean {
    return this.deps.remoteOwnerOnlyEnabled === true && requestSource(req) === "remote";
  }

  /** Mutable refs for runtime listener updates (tailscale retry/rebind). */
  getLanListeners(): Array<Pick<ListenerSource, "host" | "port">> {
    return (this.deps.lanListeners ??= []);
  }
  getTailscaleListeners(): Array<Pick<ListenerSource, "host" | "port">> {
    return (this.deps.tailscaleListeners ??= []);
  }

  resolveDevice(req: FastifyRequest, required: boolean): DeviceRow | undefined {
    const token = header(req, "x-device-token");
    if (token) return this.deps.devices.resolve(token);

    // The Electron main process injects a random local token into the renderer.
    // That token — not the source IP — identifies the embedded Cashier PC: the
    // server binds to the LAN address, so loopback checks never match here.
    const { localSetupToken, hasLocalToken } = this.deps;
    // The local token identifies the embedded Cashier PC; it is not a remote credential.
    if (
      localSetupToken &&
      hasLocalToken(req, localSetupToken) &&
      !this.isRemoteOwnerOnlyActive(req)
    )
      return this.deps.devices.ensureLocal(localSetupToken);

    if (required) throw Errors.deviceTokenInvalid();
    return undefined;
  }

  resolve(
    req: FastifyRequest,
    options: { required?: boolean } = {},
  ): AuthContext | undefined {
    const required = options.required ?? false;
    const sessionToken = header(req, "x-session-token");
    const ownerValid = this.deps.ownerSessions.check(header(req, "x-owner-token"));

    if (!sessionToken && !ownerValid) {
      if (required) throw Errors.sessionInvalid();
      return undefined;
    }

    const device = this.resolveDevice(req, Boolean(sessionToken) && !ownerValid);
    let session: ReturnType<UserSessions["resolve"]> | undefined;
    if (sessionToken) {
      try {
        if (!device) throw Errors.deviceTokenInvalid();
        session = this.deps.staffSessions.resolve(sessionToken, device.id);
      } catch (error) {
        if (required || ownerValid) throw error;
        return undefined;
      }
    }

    const ownerId = ownerUserId(this.deps.db);
    // Legacy owner sessions have user_id = NULL; new ones use the owner row id.
    const sessionIsOwner =
      session !== undefined &&
      (session.user_id === null || (ownerId !== null && session.user_id === ownerId));
    const isOwnerSession = ownerValid || sessionIsOwner;
    const userId = session?.user_id ?? (isOwnerSession ? ownerId : null);
    const permissions =
      userId === null || userId === ownerId
        ? []
        : listUserPermissions(this.deps.db, userId);
    const ctx: AuthContext = {
      userId,
      deviceId: device?.id ?? null,
      device: device ?? null,
      isOwnerSession,
      sessionIsOwner,
      elevated: ownerValid && !isOwnerSession,
      permissions,
    };
    setRequestAuth(req, ctx);
    return ctx;
  }

  /** Optional actor resolution for public routes and rollout mode. */
  preHandler() {
    return async (req: FastifyRequest): Promise<void> => {
      try {
        this.resolve(req);
      } catch {
        // Invalid headers never break a public route or the legacy behaviour.
      }
    };
  }
}

export function routePermission(req: FastifyRequest): RoutePermission | undefined {
  const config = (req as unknown as {
    routeOptions?: { config?: Record<string, unknown> };
  }).routeOptions?.config;
  const value = config?.permission;
  return value === PUBLIC || (typeof value === "string" && value !== "" )
    ? (value as RoutePermission)
    : undefined;
}

export function createRequirePermission(context: RequestContext) {
  return async function requirePermission(req: FastifyRequest): Promise<void> {
    if (!isAuthEnforced(context.deps.db)) return;
    const permission = routePermission(req);
    // A route without metadata is refused rather than silently opened.
    if (permission === undefined) throw Errors.permissionRequired();
    if (permission === PUBLIC) return;
    const ctx = context.resolve(req, { required: true });
    if (!ctx || !canWithContext(ctx, permission)) throw Errors.permissionRequired();
  };
}

/**
 * Legacy requireOwner keeps working while enforcement is off. Once on, it accepts
 * an owner session or a staff session holding the route permission; OWNER_ONLY
 * routes still demand a real owner session.
 */
export function createRequireOwnerBridge(context: RequestContext, legacy: (req: FastifyRequest) => Promise<void>) {
  return async function requireOwner(req: FastifyRequest): Promise<void> {
    if (!isAuthEnforced(context.deps.db)) return legacy(req);
    const ctx = context.resolve(req, { required: true });
    if (!ctx) throw Errors.sessionInvalid();
    const permission = routePermission(req);
    if (permission !== undefined && OWNER_ONLY_SET.has(permission)) {
      if (!ctx.isOwnerSession) throw Errors.ownerRequired();
      return;
    }
    if (ctx.isOwnerSession || ctx.elevated) return;
    if (permission === undefined || !can(ctx.permissions, permission))
      throw Errors.permissionRequired();
  };
}

export function ownerPermissionNames(): string[] {
  return [...PERMISSION_CATALOG];
}
