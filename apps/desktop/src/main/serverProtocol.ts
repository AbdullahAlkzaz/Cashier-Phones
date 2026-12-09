export type ServerMessage =
  | { type: "ready"; address: string; loopbackAddress?: string }
  | { type: "error"; message: string }
  | { type: "shutdown" };

/** Only messages from the bundled server process are accepted. */
export function parseServerMessage(value: unknown): ServerMessage | undefined {
  if (!value || typeof value !== "object") return undefined;
  const message = value as Record<string, unknown>;
  if (message.type === "ready" && typeof message.address === "string" && message.address)
    return {
      type: "ready",
      address: message.address,
      ...(typeof message.loopbackAddress === "string" &&
      /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(message.loopbackAddress)
        ? { loopbackAddress: message.loopbackAddress }
        : {}),
    };
  if (message.type === "error" && typeof message.message === "string")
    return { type: "error", message: message.message };
  if (message.type === "shutdown") return { type: "shutdown" };
  return undefined;
}

export const MAX_SERVER_RESTARTS = 3;

export function shouldRestartServer(input: {
  quitting: boolean;
  intentional: boolean;
  attempts: number;
}): boolean {
  return (
    !input.quitting &&
    !input.intentional &&
    input.attempts < MAX_SERVER_RESTARTS
  );
}

export function describeServerExit(code: number, lastError: string): string {
  const reason = lastError.trim() || "لا توجد رسالة خطأ من الخادم";
  return `خادم Cashier خرج برمز ${code}؛ السبب: ${reason}`;
}
