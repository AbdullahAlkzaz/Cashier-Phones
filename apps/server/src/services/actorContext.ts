import { AsyncLocalStorage } from "node:async_hooks";

export interface Actor {
  userId: number | null;
  deviceId: number | null;
}

const NO_ACTOR: Actor = { userId: null, deviceId: null };
const storage = new AsyncLocalStorage<Actor>();

/** Request-scoped actor; repositories use it as a fallback for legacy call sites. */
export function enterActor(actor: Actor): void {
  storage.enterWith({ ...actor });
}

export function currentActor(): Actor {
  return storage.getStore() ?? NO_ACTOR;
}

export function withActor<T>(actor: Actor, run: () => T): T {
  return storage.run({ ...actor }, run);
}
