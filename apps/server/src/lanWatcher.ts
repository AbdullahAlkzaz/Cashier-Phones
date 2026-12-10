import type http from "node:http";

export interface LanBinding {
  host: string;
  port: number;
}

/**
 * Pure planning step. The primary listener (bound by Fastify at startup) can never be
 * closed separately, so it is never scheduled for removal; extras for addresses that
 * disappeared are.
 */
export function planLanChanges(
  desired: readonly string[],
  bound: readonly string[],
  primary: string,
): { add: string[]; remove: string[] } {
  const wanted = new Set(desired);
  const have = new Set(bound);
  return {
    add: desired.filter((host) => !have.has(host)),
    remove: bound.filter((host) => host !== primary && !wanted.has(host)),
  };
}

export interface LanWatcherDeps {
  /** Actual port the primary listener got (never 0). */
  port: number;
  /** Host of the listener Fastify bound at startup. */
  primary: string;
  /** Shared, mutable array also held by the request classifier (fail-closed source check). */
  listeners: LanBinding[];
  /** The single address the server should be reachable on right now. */
  getHosts: () => string[];
  listen: (host: string, port: number) => Promise<http.Server>;
  intervalMs?: number;
  log?: (message: string, meta?: Record<string, unknown>) => void;
}

export interface LanWatcher {
  /** One reconciliation pass (the timer calls this; exposed for tests). */
  tick: () => Promise<void>;
  stop: () => Promise<void>;
}

export const LAN_WATCH_INTERVAL_MS = 5_000;

/**
 * Keeps the server reachable when the PC's LAN address changes (new Wi-Fi, router swap,
 * DHCP renewal). It always binds a specific private address, never a wildcard, and only
 * addresses registered in `listeners` are classified as LAN by the request guard.
 */
export function startLanWatcher(deps: LanWatcherDeps): LanWatcher {
  const extras = new Map<string, http.Server>();
  const log = deps.log ?? (() => undefined);
  let busy = false;
  let stopped = false;

  const closeServer = (server: http.Server) =>
    new Promise<void>((resolve) => server.close(() => resolve()));

  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const { add, remove } = planLanChanges(
        deps.getHosts(),
        deps.listeners.map((l) => l.host),
        deps.primary,
      );
      for (const host of remove) {
        const index = deps.listeners.findIndex((l) => l.host === host);
        if (index >= 0) deps.listeners.splice(index, 1);
        const server = extras.get(host);
        extras.delete(host);
        if (server) await closeServer(server);
        log("LAN listener removed", { host });
      }
      for (const host of add) {
        try {
          const server = await deps.listen(host, deps.port);
          if (stopped) {
            await closeServer(server);
            return;
          }
          extras.set(host, server);
          deps.listeners.push({ host, port: deps.port });
          log("LAN listener attached", { host, port: deps.port });
        } catch (error) {
          log("LAN listener attach failed", {
            host,
            code: (error as NodeJS.ErrnoException).code ?? "UNKNOWN",
          });
        }
      }
    } finally {
      busy = false;
    }
  };

  const timer = setInterval(() => void tick(), deps.intervalMs ?? LAN_WATCH_INTERVAL_MS);
  timer.unref?.();

  return {
    tick,
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      const servers = [...extras.values()];
      extras.clear();
      await Promise.all(servers.map(closeServer));
    },
  };
}
