import path from "node:path";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import { ZodError } from "zod";
import {
  authEnforcedUpdateSchema,
  autoLockUpdateSchema,
  remoteUrlUpdateSchema,
  setupSchema,
  unlockSchema,
  resetSchema,
  updateSettingsSchema,
} from "@cashier/shared";
import { arabicZodMessage } from "./validationMessages.js";
import type { Db } from "./db/index.js";
import { assertNotAppDataPath, vitestDataDir } from "./db/pathGuard.js";
import { AppError, Errors } from "./errors.js";
import { OwnerSessions } from "./auth/ownerSession.js";
import {
  RequestContext,
  canWithContext,
  createRequireOwnerBridge,
  createRequirePermission,
  isAuthEnforced,
  requestAuth,
  requestActor,
  routePermission,
} from "./auth/requestContext.js";
import { registerRoutePermissions } from "./auth/routePermissions.js";
import { clientKey, isLocalOnlyRequest, isRemoteAllowedPath, isTailscaleBlockedPath, isViaTunnel, normalizeRequestPath, REMOTE_ALLOWED_PUBLIC_PATHS } from "./auth/tunnel.js";
import type { ListenerSource } from "./auth/tunnel.js";
import { isRemoteOwnerOnlyEnabled } from "./config.js";
import { createCostRedactionHook } from "./auth/responseRedaction.js";
import { missingAuthPrerequisites } from "./services/authReadinessService.js";
import * as auth from "./services/authService.js";
import {
  getPublicSettings,
  updateSettings,
} from "./services/settingsService.js";
import {
  getRemoteUrl,
  setRemoteUrl,
} from "./services/serverInfoService.js";
import { audit } from "./services/auditService.js";
import { enterActor } from "./services/actorContext.js";
import { DevicesService } from "./services/devicesService.js";
import { ServerProofThrottle } from "./services/serverProofThrottle.js";
import { registerInventoryRoutes } from "./routes/inventoryRoutes.js";
import { registerStocktakeRoutes } from "./routes/stocktakeRoutes.js";
import { registerPurchasesRoutes } from "./routes/purchasesRoutes.js";
import { registerPurchaseOrdersRoutes } from "./routes/purchaseOrdersRoutes.js";
import { registerSuppliersRoutes } from "./routes/suppliersRoutes.js";
import { registerCustomersRoutes } from "./routes/customersRoutes.js";
import { registerSearchRoutes } from "./routes/searchRoutes.js";
import { registerDeviceCatalogRoutes } from "./routes/deviceCatalogRoutes.js";
import { registerSalesRoutes } from "./routes/salesRoutes.js";
import { registerSalesDashboardRoutes } from "./routes/salesDashboardRoutes.js";
import { registerReportsRoutes } from "./routes/reportsRoutes.js";
import { registerReturnsRoutes } from "./routes/returnsRoutes.js";
import { registerRepairsRoutes } from "./routes/repairsRoutes.js";
import { registerAccountsRoutes } from "./routes/accountsRoutes.js";
import { registerRecurringExpensesRoutes } from "./routes/recurringExpensesRoutes.js";
import { registerPurchaseAttachmentRoutes } from "./routes/purchaseAttachmentRoutes.js";
import { registerPrintRoutes } from "./routes/printRoutes.js";
import { registerLogoRoutes } from "./routes/logoRoutes.js";
import { registerAuthRoutes } from "./routes/authRoutes.js";
import {
  createRestoreGate,
  isRestorePath,
  registerBackupRoutes,
} from "./routes/backupRoutes.js";
import { UserSessions } from "./services/userSessionsService.js";

export interface AppDeps {
  db: Db;
  sessions?: OwnerSessions;
  localSetupToken?: string;
  imageDir?: string;
  dataDir?: string;
  reloadDatabase?: (sourceFile: string) => void | Promise<void>;
  authClock?: () => number;
  /** LAN base URL clients can reach this server on (e.g. http://192.168.1.2:3000). */
  lanUrl?: string;
  /** Actual LAN listener(s) the server is bound to (for fail-closed classification). */
  lanListeners?: Array<Pick<ListenerSource, "host" | "port">>;
  /** Tailscale listeners; mutable ref updated by runtime retry when interface appears. */
  tailscaleListeners?: Array<Pick<ListenerSource, "host" | "port">>;
  /** Actual tailscale URL (http://100.x:port) only while listener is running; undefined otherwise. */
  getTailscaleUrl?: () => string | undefined;
  /**
   * When false (production with a real loopback listener) a loopback peer is NOT
   * trusted: it needs the local token or a device credential, and a foreign Host
   * header is refused. Defaults to true so existing behaviour and tests are unchanged.
   */
  trustLoopback?: boolean;
}

const isLoopback = (ip: string) =>
  ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
// /setup is public here only so the route itself can answer precisely (loopback-only + once-only).
const PUBLIC_PATHS = new Set([
  "/api/v1/health",
  "/api/v1/setup/status",
  "/api/v1/setup",
  "/api/v1/server-info",
  "/api/v1/server-proof",
]);
/** The LAN key alone opens only pairing and the reads needed before pairing. */
const LAN_KEY_PRE_PAIR_PATHS = new Set([
  "/api/v1/health",
  "/api/v1/setup/status",
  "/api/v1/auth/me",
  "/api/v1/auth/users",
  "/api/v1/devices/pair",
  "/api/v1/settings/logo",
  "/api/v1/owner/unlock",
  "/api/v1/owner/lock",
  "/api/v1/owner/reset",
]);
/** Paths that need neither a device credential nor the LAN key (pairing). */
const NO_CREDENTIAL_PATHS = new Set(["/api/v1/devices/pair"]);
const deviceName = (req: FastifyRequest): string | undefined => {
  const raw = String(req.headers["x-device-name"] ?? "").slice(0, 120);
  try {
    return decodeURIComponent(raw).slice(0, 40) || undefined;
  } catch {
    return undefined;
  }
};

const hasLocalToken = (
  request: FastifyRequest,
  localSetupToken?: string,
): boolean => {
  const supplied = request.headers["x-cashier-local-token"];
  return (
    typeof supplied === "string" &&
    localSetupToken !== undefined &&
    supplied === localSetupToken
  );
};

export async function buildApp({
  db,
  sessions,
  localSetupToken,
  imageDir,
  dataDir,
  reloadDatabase,
  authClock = Date.now,
  lanUrl,
  lanListeners = [],
  tailscaleListeners = [],
  getTailscaleUrl,
  trustLoopback = true,
}: AppDeps): Promise<FastifyInstance> {
  if (dataDir) assertNotAppDataPath(dataDir, "مجلد البيانات");
  if (imageDir) assertNotAppDataPath(imageDir, "مجلد الصور");
  const backupDataDir =
    dataDir ??
    (imageDir
      ? path.dirname(imageDir)
      : process.env.VITEST
        ? vitestDataDir()
        : path.resolve("data"));
  assertNotAppDataPath(backupDataDir, "مجلد النسخ الاحتياطي");
  // An injected session keeps tests deterministic; production reads auto_lock_minutes live.
  const ownerSessions = sessions ?? new OwnerSessions(authClock, () => auth.autoLockMs(db));
  const staffSessions = new UserSessions(db, authClock);
  const authDevices = new DevicesService(db, authClock);
  const remoteOwnerOnlyEnabled = isRemoteOwnerOnlyEnabled();
  const context = new RequestContext({
    db,
    ownerSessions,
    staffSessions,
    devices: authDevices,
    localSetupToken,
    isLoopback,
    hasLocalToken,
    lanListeners,
    tailscaleListeners,
    remoteOwnerOnlyEnabled,
  });
  /** Server-side technician scope; inert while auth_enforced = 0. */
  const repairScope = (req: FastifyRequest) => {
    const ctx = requestAuth(req) ?? context.resolve(req);
    if (!ctx) return undefined;
    if (ctx.isOwnerSession) return { userId: null, canViewAll: true };
    return {
      userId: ctx.userId,
      canViewAll: canWithContext(ctx, "view.repairs.all"),
    };
  };
  const app = Fastify({ logger: false, bodyLimit: 1_000_000 });
  const restoreGate = createRestoreGate();
  registerRoutePermissions(app);
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(multipart, {
    limits: { fileSize: 10 * 1024 * 1024, files: 5, fields: 2 },
  });
  await app.register(cors, {
    origin: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "content-type",
      "authorization",
      "x-access-key",
      "x-owner-token",
      "x-session-token",
      "x-device-token",
      "x-device-name",
      "x-cashier-local-token",
      "x-idempotency-key",
    ],
  });

  // Errors: { code, message_ar, details?, fields? } — أخطاء Zod: { code: "VALIDATION", message_ar, fields: [{ path, message_ar }] }
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppError)
      return reply
        .status(err.status)
        .send({
          code: err.code,
          message_ar: err.messageAr,
          ...(err.details ? { details: err.details } : {}),
          ...(err.field ? { fields: [{ path: err.field, message_ar: err.messageAr }] } : {}),
        });
    if (err instanceof ZodError) {
      const fields = err.issues.map((issue) => ({
        path: (issue.path ?? []).map((p) => String(p)).join("."),
        message_ar: arabicZodMessage(issue.message),
      }));
      return reply
        .status(400)
        .send({
          code: "VALIDATION",
          message_ar: fields[0]?.message_ar ?? "بيانات غير صحيحة",
          fields,
        });
    }
    console.error("Cashier API error", {
      name: err instanceof Error ? err.name : "UnknownError",
      message: err instanceof Error ? err.message : String(err),
      method: _req.method,
      url: _req.url.split("?")[0],
    });
    return reply
      .status(500)
      .send({ code: "INTERNAL", message_ar: "حدث خطأ غير متوقع" });
  });

  // During restore only the restore route itself is allowed; everything else gets 503.
  // In normal operation the flag is false, so this hook is a no-op.
  app.addHook("onRequest", async (req) => {
    if (restoreGate.active && !isRestorePath(req.url)) throw Errors.restoreInProgress();
  });

  // Phase 1 (flagged): classify source by listener local address/port only.
  // No policy change here; route guards still use existing behavior.
  app.addHook("onRequest", async (req) => {
    context.source(req);
  });

  // Phase 2 (flagged): remote is owner-only. Deny-by-default on remote with
  // explicit allowlist. LAN is unaffected; flag off => no behavior change.
  const remoteDenyAudit = new Map<string, number>();
  const REMOTE_DENY_AUDIT_WINDOW_MS = 30_000;
  const auditRemoteDeny = (req: FastifyRequest, path: string, reason: string) => {
    const key = `${path}\0${reason}`;
    const now = Date.now();
    const last = remoteDenyAudit.get(key) ?? 0;
    if (now - last < REMOTE_DENY_AUDIT_WINDOW_MS) return;
    remoteDenyAudit.set(key, now);
    // prune occasionally
    if (remoteDenyAudit.size > 500) {
      for (const [k, ts] of remoteDenyAudit) if (now - ts >= REMOTE_DENY_AUDIT_WINDOW_MS) remoteDenyAudit.delete(k);
    }
    audit(db, {
      action: "remote.access_denied_non_owner",
      deviceName: deviceName(req),
      ...requestActor(req),
      after: { path, reason, source: "remote" },
    });
  };

  app.addHook("onRequest", async (req) => {
    if (!context.isRemoteOwnerOnlyActive(req)) return;
    const rawPath = req.url ?? "/";
    const normalized = normalizeRequestPath(rawPath);
    if (!normalized) {
      auditRemoteDeny(req, rawPath.split("?")[0] ?? "/", "invalid_path");
      throw Errors.remoteActionBlocked();
    }
    const path = normalized;
    if (!path.startsWith("/api/v1")) return;

    // Sensitive and owner-only routes stay unreachable on remote even when the path
    // is added to the public allowlist: blocking wins over allowlisting.
    const permission = routePermission(req);
    if (isTailscaleBlockedPath(path, permission)) {
      auditRemoteDeny(req, path, "blocked_path");
      throw Errors.remoteActionBlocked();
    }

    // When auth is not enforced on a remote source, reject everything outside the
    // public allowlist. Do not rely on loopback exceptions (remote classification
    // is already fail-closed; loopback is classified lan).
    if (!isAuthEnforced(db)) {
      if (REMOTE_ALLOWED_PUBLIC_PATHS.has(path)) return;
      auditRemoteDeny(req, path, "auth_not_enforced_remote");
      throw Errors.remoteActionBlocked();
    }

    if (REMOTE_ALLOWED_PUBLIC_PATHS.has(path)) return;
    // Deny-by-default on remote: only explicitly allowlisted paths proceed.
    if (!isRemoteAllowedPath(path)) {
      auditRemoteDeny(req, path, "not_allowlisted");
      throw Errors.remoteActionBlocked();
    }
  });

  // Remote access must not expose the unauthenticated API while auth is still off.
  app.addHook("onRequest", async (req) => {
    const path = req.url.split("?")[0]!;
    if (
      isViaTunnel(req) &&
      path.startsWith("/api/v1") &&
      !isAuthEnforced(db) &&
      path !== "/api/v1/health" &&
      path !== "/api/v1/server-proof" &&
      path !== "/api/v1/setup/status"
    )
      throw Errors.remoteNeedsAuth();
  });

  /** A paired device token or a live session is what opens ordinary routes on the LAN. */
  const hasOwnCredential = (req: FastifyRequest): boolean => {
    const ownerToken = req.headers["x-owner-token"];
    if (typeof ownerToken === "string" && ownerSessions.check(ownerToken))
      return true;
    try {
      if (context.resolveDevice(req, false)) return true;
    } catch {
      // An invalid device token is not a credential.
    }
    try {
      return context.resolve(req) !== undefined;
    } catch {
      return false;
    }
  };

  // Real loopback listener: refuse foreign Host headers (DNS rebinding from a browser page).
  app.addHook("onRequest", async (req) => {
    if (trustLoopback) return;
    const local = req.socket.localAddress;
    if (!local || !isLoopback(local)) return;
    const host = String(req.headers.host ?? "").toLowerCase();
    const name = host.startsWith("[")
      ? host.slice(0, host.indexOf("]") + 1)
      : (host.split(":")[0] ?? "");
    if (name !== "127.0.0.1" && name !== "localhost" && name !== "[::1]")
      throw Errors.localOnly();
  });

  // LAN access: loopback (the Cashier PC itself) is trusted. Another device may
  // present a paired device credential, or the shared key for pairing/pre-pair reads.
  app.addHook("onRequest", async (req) => {
    const path = req.url.split("?")[0]!;
    if (
      !path.startsWith("/api/v1") ||
      PUBLIC_PATHS.has(path) ||
      (trustLoopback && isLoopback(req.ip) && !isViaTunnel(req)) ||
      (!context.isRemoteOwnerOnlyActive(req) && hasLocalToken(req, localSetupToken))
    )
      return;
    if (!auth.isSetup(db)) throw Errors.notSetup();
    if (NO_CREDENTIAL_PATHS.has(path)) return;
    if (hasOwnCredential(req)) return;
    if (
      !auth.lanKeyMatches(db, req.headers["x-access-key"] as string | undefined)
    )
      throw Errors.badLanKey();
    if (!LAN_KEY_PRE_PAIR_PATHS.has(path)) throw Errors.lanKeyScope();
  });

  app.addHook("preHandler", context.preHandler());
  app.addHook("preHandler", async (req) => enterActor(requestActor(req)));

  // Phase 2 (flagged): any authenticated non-owner session is denied on remote.
  app.addHook("preHandler", async (req) => {
    if (!context.isRemoteOwnerOnlyActive(req)) return;
    const path = normalizeRequestPath(req.url ?? "/") ?? (req.url.split("?")[0] ?? "/");
    if (isTailscaleBlockedPath(path, routePermission(req))) {
      auditRemoteDeny(req, path, "blocked_path");
      throw Errors.remoteActionBlocked();
    }
    if (REMOTE_ALLOWED_PUBLIC_PATHS.has(path)) return;
    if (path === "/api/v1/auth/login" || path === "/api/v1/auth/owner-login") return;
    const ctx = requestAuth(req);
    if (!ctx) return;
    if (!ctx.isOwnerSession) {
      audit(db, {
        action: "remote.access_denied_non_owner",
        deviceName: deviceName(req),
        ...requestActor(req),
        after: { path, reason: "non_owner_session", source: "remote" },
      });
      throw Errors.remoteOwnerOnly();
    }
  });

  // Sensitive management and pairing stay unreachable through a public tunnel.
  // The same check runs for remote-classified requests (flag on), so local-only /
  // owner-only routes stay blocked even if a path was added to the remote allowlist.
  app.addHook("preHandler", async (req) => {
    const remoteActive = context.isRemoteOwnerOnlyActive(req);
    if (!isViaTunnel(req) && !remoteActive) return;
    const path = req.url.split("?")[0]!;
    if (!isLocalOnlyRequest(path, routePermission(req))) return;
    if (remoteActive) throw Errors.remoteActionBlocked();
    throw Errors.localOnly();
  });
  app.addHook("preHandler", createRequirePermission(context));
  app.addHook("preSerialization", createCostRedactionHook(db));

  const legacyRequireOwner = async (req: FastifyRequest) => {
    if (!ownerSessions.check(req.headers["x-owner-token"] as string | undefined))
      throw Errors.ownerRequired();
  };
  const requireOwner = createRequireOwnerBridge(context, legacyRequireOwner);
  const isOwner = (req: FastifyRequest): boolean => {
    const ctx = requestAuth(req) ?? context.resolve(req);
    return Boolean(ctx?.isOwnerSession || ctx?.elevated);
  };
  /** Actual owner session only; a staff session carrying an owner token is excluded. */
  const isOwnerSession = (req: FastifyRequest): boolean => {
    const rawToken = req.headers["x-owner-token"];
    const ownerTokenValid =
      typeof rawToken === "string" && ownerSessions.check(rawToken);
    const hasSession = typeof req.headers["x-session-token"] === "string";
    try {
      const ctx = requestAuth(req) ?? context.resolve(req);
      // A staff session plus an owner token stays staff here; an owner session has
      // its own row (new id or legacy NULL) and an owner token alone still works.
      if (ctx) return ctx.sessionIsOwner || (ownerTokenValid && !hasSession);
      return ownerTokenValid;
    } catch {
      // An owner token alone is enough while enforcement is off; an invalid
      // staff session never turns a plain staff request into an owner request.
      return ownerTokenValid;
    }
  };
  const isStaff = (req: FastifyRequest): boolean => {
    const ctx = requestAuth(req) ?? context.resolve(req);
    return Boolean(ctx && !ctx.isOwnerSession && ctx.userId !== null);
  };
  const requireExpense = async (req: FastifyRequest) => {
    const enforced = isAuthEnforced(db);
    let ctx: ReturnType<typeof requestAuth>;
    try {
      ctx = requestAuth(req) ?? context.resolve(req, { required: enforced });
    } catch (error) {
      // Without enforcement an invalid session must not break the old flow;
      // a valid owner token still passes through legacyRequireOwner below.
      if (enforced) throw error;
    }
    if (!ctx) {
      if (enforced) throw Errors.sessionInvalid();
      return legacyRequireOwner(req);
    }
    if (ctx.isOwnerSession || ctx.elevated) return;
    if (!canWithContext(ctx, "action.expense.create")) throw Errors.permissionRequired();
  };
  /**
   * Legacy bridge for role-used account screens. Enforcement off still means "no
   * session -> old owner-token rule", but a valid staff session now obeys the
   * same route permission it obeys when enforcement is on. Owner-only paths are
   * deliberately absent, so they keep the old owner-token requirement.
   */
  const LEGACY_ROLE_PERMISSIONS = new Set<string>([
    "tab.accounts.debts",
    "tab.accounts.cashbox",
    "action.cash.adjust",
    "action.cash.transfer",
    "action.wallet.manage",
    "action.deposit.view",
    "action.closing.view",
    "action.closing.review",
    "action.closing.reopen",
  ]);
  const legacyRoleRequireOwner = async (req: FastifyRequest) => {
    if (isAuthEnforced(db)) return requireOwner(req);
    const permission = routePermission(req);
    if (!permission || !LEGACY_ROLE_PERMISSIONS.has(permission))
      return legacyRequireOwner(req);
    let ctx: ReturnType<typeof requestAuth>;
    try {
      ctx = requestAuth(req) ?? context.resolve(req);
    } catch {
      return legacyRequireOwner(req);
    }
    if (!ctx) return legacyRequireOwner(req);
    if (ctx.isOwnerSession || ctx.elevated) return;
    if (!canWithContext(ctx, permission)) throw Errors.permissionRequired();
  };
  const canViewSupplierBalances = (req: FastifyRequest): boolean => {
    if (isOwner(req)) return true;
    try {
      const ctx = requestAuth(req) ?? context.resolve(req);
      return Boolean(ctx && canWithContext(ctx, "tab.suppliers.account"));
    } catch {
      return false;
    }
  };
  /**
   * Narrow bridge for screens that now use flexible permissions while
   * auth_enforced is still 0. Only these inventory/return routes accept a staff
   * session; every other legacy owner route keeps the old owner-token rule.
   */
  const LEGACY_INVENTORY_PERMISSIONS = new Set<string>([
    "action.category.manage",
    "action.product.manage",
    "action.phone.manage",
    "action.purchase.return",
    "page.purchases",
  ]);
  const legacyInventoryRequireOwner = async (req: FastifyRequest) => {
    if (isAuthEnforced(db)) return requireOwner(req);
    const permission = routePermission(req);
    if (!permission || !LEGACY_INVENTORY_PERMISSIONS.has(permission))
      return legacyRequireOwner(req);
    let ctx: ReturnType<typeof requestAuth>;
    try {
      ctx = requestAuth(req) ?? context.resolve(req);
    } catch {
      return legacyRequireOwner(req);
    }
    if (!ctx) return legacyRequireOwner(req);
    if (ctx.isOwnerSession || ctx.elevated) return;
    if (!canWithContext(ctx, permission)) throw Errors.permissionRequired();
  };
  /**
   * Narrow bridge for the six pages that now use flexible permissions. While
   * auth_enforced is 0 these routes accept a staff session holding the route
   * permission; owner-only paths (users, devices, backup, security) are absent.
   */
  const LEGACY_FLEXIBLE_PERMISSIONS = new Set<string>([
    "page.stocktake",
    "action.stocktake.count",
    "action.stocktake.approve",
    "tab.sales.list",
    "page.purchases",
    "action.purchase.create",
    "action.purchase.edit",
    "action.purchase.attachment",
    "page.suppliers",
    "action.supplier.manage",
    "action.supplier.pay",
    "action.supplier.schedule.manage",
    "tab.suppliers.account",
    "tab.suppliers.purchases",
    "tab.suppliers.products",
    "tab.suppliers.phones",
    "page.customers",
    "action.customer.manage",
    "action.customer.collect",
    "action.sale.credit",
    "action.settings.manage",
    "action.settings.logo",
    "page.repairs",
    "action.repair.intake",
    "action.repair.work",
    "action.repair.status",
    "action.repair.addPart",
    "action.repair.voidPart",
    "action.repair.requestPrice",
    "action.repair.decidePrice",
    "action.repair.collectPayment",
    "action.repair.deliver",
    "action.repair.cancel",
  ]);
  const legacyFlexibleRequireOwner = async (req: FastifyRequest) => {
    if (isAuthEnforced(db)) return requireOwner(req);
    const permission = routePermission(req);
    if (!permission || !LEGACY_FLEXIBLE_PERMISSIONS.has(permission))
      return legacyRequireOwner(req);
    let ctx: ReturnType<typeof requestAuth>;
    try {
      ctx = requestAuth(req) ?? context.resolve(req);
    } catch {
      return legacyRequireOwner(req);
    }
    if (!ctx) return legacyRequireOwner(req);
    if (ctx.isOwnerSession || ctx.elevated) return;
    if (!canWithContext(ctx, permission)) throw Errors.permissionRequired();
  };
  /**
   * A partial sale is only possible with a named customer. The UI sends `payments: []` for a full
   * credit sale and a shorter split list for a partial one; a full cash sale omits it. Owner tokens keep working
   * while auth_enforced=0; with enforcement on, only a session with action.sale.credit passes.
   */
  const requireSaleCredit = async (req: FastifyRequest) => {
    const body = req.body as
      | { customer_id?: unknown; payments?: unknown }
      | undefined;
    if (
      !body ||
      body.customer_id === undefined ||
      !Array.isArray(body.payments)
    )
      return;
    if (isAuthEnforced(db)) {
      let ctx: ReturnType<typeof requestAuth>;
      try {
        ctx = requestAuth(req) ?? context.resolve(req);
      } catch {
        throw Errors.sessionInvalid();
      }
      if (!ctx) throw Errors.sessionInvalid();
      if (
        ctx.isOwnerSession ||
        ctx.elevated ||
        canWithContext(ctx, "action.sale.credit")
      )
        return;
      throw Errors.permissionRequired();
    }
    let ctx: ReturnType<typeof requestAuth>;
    try {
      ctx = requestAuth(req) ?? context.resolve(req);
    } catch {
      return legacyRequireOwner(req);
    }
    if (!ctx) return legacyRequireOwner(req);
    if (ctx.isOwnerSession || ctx.elevated) return;
    if (!canWithContext(ctx, "action.sale.credit"))
      throw Errors.permissionRequired();
  };
  const requireOwnerIfPriceChange = async (req: FastifyRequest) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if ("cost_price" in body || "sale_price" in body) await requireOwner(req);
  };

  app.get("/api/v1/health", async () => ({ ok: true }));
  app.get("/api/v1/setup/status", async () => ({ is_setup: auth.isSetup(db) }));

  app.post("/api/v1/setup", async (req, reply) => {
    if (
      (!(trustLoopback && isLoopback(req.ip)) || isViaTunnel(req)) &&
      !hasLocalToken(req, localSetupToken)
    )
      throw Errors.localOnly();
    const body = setupSchema.parse(req.body);
    try {
      const { recoveryCode, lanKey } = await auth.setupOwner(
        db,
        body.password,
        body.shop_name,
      );
      // Shown ONCE. Never retrievable again.
      return reply
        .status(201)
        .send({ recovery_code: recoveryCode, lan_access_key: lanKey });
    } catch (error) {
      if (error instanceof AppError) throw error;
      console.error("Cashier initial setup failed", {
        name: error instanceof Error ? error.name : "UnknownError",
        message: error instanceof Error ? error.message : String(error),
        method: req.method,
        url: req.url.split("?")[0],
      });
      throw Errors.setupFailed();
    }
  });

  app.post("/api/v1/owner/unlock", async (req) => {
    const { password } = unlockSchema.parse(req.body);
    const client = clientKey(req);
    const wait = ownerSessions.lockedFor(client);
    if (wait) throw Errors.locked(wait);
    if (!(await auth.verifyOwnerPassword(db, password))) {
      const failure = ownerSessions.recordFailure(client);
      audit(db, {
        action: "owner.unlock_failed",
        deviceName: deviceName(req),
        ...requestActor(req),
      });
      throw Errors.badPassword(failure.remaining);
    }
    ownerSessions.recordSuccess(client);
    const s = ownerSessions.create();
    return { token: s.token, expires_in: s.expiresInSec };
  });

  app.post("/api/v1/owner/lock", async (req) => {
    ownerSessions.revoke(req.headers["x-owner-token"] as string | undefined);
    return { ok: true };
  });

  app.post("/api/v1/owner/reset", async (req) => {
    const { recovery_code, new_password } = resetSchema.parse(req.body);
    const client = clientKey(req);
    const wait = ownerSessions.lockedFor(client);
    if (wait) throw Errors.locked(wait);
    try {
      const { recoveryCode } = await auth.resetPassword(
        db,
        recovery_code,
        new_password,
      );
      // Emergency access: a forgotten or locked owner password must always be
      // recoverable, and recovery turns enforcement off so the owner can log in.
      if (isAuthEnforced(db)) {
        db.transaction(() => {
          updateSettings(db, { auth_enforced: "0" });
          audit(db, {
            action: "settings.auth_enforced.changed",
            deviceName: deviceName(req),
            userId: null,
            deviceId: null,
            before: { enabled: true },
            after: { enabled: false },
          });
        })();
      }
      ownerSessions.recordSuccess(client);
      ownerSessions.revokeAll();
      return { recovery_code: recoveryCode, auth_enforced: false };
    } catch (e) {
      if (e instanceof AppError && e.code === "BAD_RECOVERY_CODE")
        ownerSessions.recordFailure(client);
      throw e;
    }
  });

  app.get("/api/v1/settings", async () => getPublicSettings(db));

  app.put("/api/v1/settings", { preHandler: legacyFlexibleRequireOwner }, async (req) => {
    const changes = updateSettingsSchema.parse(req.body);
    const diff = updateSettings(db, changes);
    if (Object.keys(diff).length)
      audit(db, {
        action: "settings.update",
        deviceName: deviceName(req),
        ...requestActor(req),
        before: Object.fromEntries(
          Object.entries(diff).map(([k, v]) => [k, v.before]),
        ),
        after: Object.fromEntries(
          Object.entries(diff).map(([k, v]) => [k, v.after]),
        ),
      });
    return getPublicSettings(db);
  });

  /** Optional public tunnel URL; empty means unset. Owner-only. */
  app.get("/api/v1/settings/remote-url", { preHandler: requireOwner }, async () => ({
    remote_url: getRemoteUrl(db),
  }));

  app.put("/api/v1/settings/remote-url", { preHandler: requireOwner }, async (req) => {
    const { remote_url } = remoteUrlUpdateSchema.parse(req.body);
    const before = getRemoteUrl(db);
    if (before !== remote_url)
      db.transaction(() => {
        setRemoteUrl(db, remote_url);
        audit(db, {
          action: "settings.remote_url.changed",
          deviceName: deviceName(req),
          ...requestActor(req),
          before: { remote_url: before },
          after: { remote_url },
        });
      })();
    return { remote_url };
  });

  app.put("/api/v1/settings/auto-lock", { preHandler: requireOwner }, async (req) => {    const { auto_lock_minutes: minutes } = autoLockUpdateSchema.parse(req.body);
    const before = auth.autoLockMs(db) / 60_000;
    if (before !== minutes) {
      db.transaction(() => {
        updateSettings(db, { auto_lock_minutes: String(minutes) });
        audit(db, {
          action: "settings.auto_lock.changed",
          deviceName: deviceName(req),
          ...requestActor(req),
          before: { auto_lock_minutes: before },
          after: { auto_lock_minutes: minutes },
        });
      })();
    }
    return { auto_lock_minutes: minutes };
  });

  app.get("/api/v1/settings/auth-enforced", { preHandler: requireOwner }, async () => ({
    enabled: isAuthEnforced(db),
  }));

  app.put("/api/v1/settings/auth-enforced", { preHandler: requireOwner }, async (req) => {
    const { enabled } = authEnforcedUpdateSchema.parse(req.body);
    if (enabled) {
      const missing = missingAuthPrerequisites(db);
      if (missing.length) throw Errors.authNotReady(missing);
    }
    const before = isAuthEnforced(db);
    if (before !== enabled) {
      db.transaction(() => {
        updateSettings(db, { auth_enforced: enabled ? "1" : "0" });
        audit(db, {
          action: "settings.auth_enforced.changed",
          deviceName: deviceName(req),
          ...requestActor(req),
          before: { enabled: before },
          after: { enabled },
        });
      })();
    }
    return { enabled };
  });

  registerStocktakeRoutes(app, { db, requireOwner: legacyFlexibleRequireOwner });

  registerInventoryRoutes(app, {
    db,
    requireOwnerIfPriceChange,
    requireOwner: legacyInventoryRequireOwner,
    imageDir,
  });
  registerPurchasesRoutes(app, { db, requireOwner: legacyFlexibleRequireOwner, isOwner, now: authClock });
  registerPurchaseOrdersRoutes(app, { db, isOwner });
  registerSuppliersRoutes(app, {
    db,
    requireOwner: legacyFlexibleRequireOwner,
    scheduleNow: authClock,
  });
  registerPurchaseAttachmentRoutes(app, { db, requireOwner: legacyFlexibleRequireOwner, imageDir });
  registerCustomersRoutes(app, {
    db,
    requireOwner: legacyFlexibleRequireOwner,
  });
  registerSearchRoutes(app, { db });
  registerDeviceCatalogRoutes(app, { db });
  registerSalesRoutes(app, {
    db,
    requireOwner,
    requireCredit: requireSaleCredit,
  });
  registerSalesDashboardRoutes(app, {
    db,
    requireOwner: legacyFlexibleRequireOwner,
    isOwner,
    now: authClock,
  });
  registerReportsRoutes(app, { db, canViewSupplierBalances, requireOwner });
  registerReturnsRoutes(app, {
    db,
    requireOwner: legacyInventoryRequireOwner,
    isOwner,
  });
  registerRepairsRoutes(app, { db, requireOwner: legacyFlexibleRequireOwner, scope: repairScope });
  registerAccountsRoutes(app, {
    db,
    requireOwner: legacyRoleRequireOwner,
    requireDebts: legacyRoleRequireOwner,
    canViewSupplierBalances,
    requireExpense,
    isOwner,
    isOwnerSession,
    isStaff,
    deviceName,
    imageDir,
  });
  registerRecurringExpensesRoutes(app, { db, requireOwner, deviceName });
  registerBackupRoutes(app, {
    db,
    dataDir: backupDataDir,
    imageDir: imageDir ?? path.join(backupDataDir, "images"),
    reloadDatabase:
      reloadDatabase ??
      (() => {
        throw new Error("استبدال قاعدة البيانات غير متاح في هذه البيئة");
      }),
    requireOwner,
    deviceName,
    restoreGate,
  });
  registerPrintRoutes(app, { db, imageDir, requireOwner });
  registerLogoRoutes(app, { db, requireOwner: legacyFlexibleRequireOwner, imageDir });

  const serverProofThrottle = new ServerProofThrottle({ max: 20, windowMs: 60_000 });
  app.addHook("onClose", async () => {
    serverProofThrottle.stop();
  });

  registerAuthRoutes(app, {
    db,
    ownerSessions,
    staffSessions,
    devices: authDevices,
    context,
    requireOwner,
    deviceName,
    authClock,
    lanUrl,
    getTailscaleUrl,
    serverProofThrottle,
  });

  return app;
}
