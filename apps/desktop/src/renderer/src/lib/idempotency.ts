/** Money writes that the server records once per `x-idempotency-key`. */
const MONEY_WRITES =
  /^\/(customers\/\d+\/(collections|opening)|suppliers\/\d+\/payments|accounts\/(expenses|adjustments|transfers|deposits|owner\/deposits|main\/count)|recurring-expenses\/\d+\/pay)$/;

/** How long an unanswered write keeps its key, so pressing save again cannot record it twice. */
const KEEP_MS = 10 * 60 * 1000;
const pending = new Map<string, { key: string; at: number }>();

function newKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function idempotencyFor(method: string, path: string, body: unknown) {
  if (method !== "POST" || !MONEY_WRITES.test(path)) return null;
  if ((body as { dry_run?: unknown } | null | undefined)?.dry_run === true) return null;
  const id = `${path} ${JSON.stringify(body ?? null)}`;
  const known = pending.get(id);
  const entry = known && Date.now() - known.at < KEEP_MS ? known : { key: newKey(), at: Date.now() };
  pending.set(id, entry);
  return {
    key: entry.key,
    /**
     * Forget the key only when the outcome is certain. No answer, a server error, or an
     * auth refusal on a retry says nothing about whether the first attempt was saved.
     */
    answered(status: number): void {
      const certain = status < 300 || [400, 404, 409, 422].includes(status);
      if (certain && pending.get(id) === entry) pending.delete(id);
    },
  };
}
