import { describe, expect, it } from "vitest";
import {
  describeServerExit,
  MAX_SERVER_RESTARTS,
  parseServerMessage,
  shouldRestartServer,
} from "./serverProtocol";

describe("server process protocol", () => {
  it("accepts only known messages from the bundled server process", () => {
    expect(parseServerMessage({ type: "ready", address: "http://127.0.0.1:4789" })).toEqual({
      type: "ready",
      address: "http://127.0.0.1:4789",
    });
    expect(parseServerMessage({ type: "shutdown" })).toEqual({ type: "shutdown" });
    expect(parseServerMessage({ type: "ready", address: 1 })).toBeUndefined();
    expect(parseServerMessage("ready")).toBeUndefined();
  });

  it("restarts unexpected exits up to the limit but never during quit", () => {
    expect(
      shouldRestartServer({ quitting: false, intentional: false, attempts: 0 }),
    ).toBe(true);
    expect(
      shouldRestartServer({ quitting: false, intentional: false, attempts: MAX_SERVER_RESTARTS }),
    ).toBe(false);
    expect(
      shouldRestartServer({ quitting: true, intentional: false, attempts: 0 }),
    ).toBe(false);
    expect(
      shouldRestartServer({ quitting: false, intentional: true, attempts: 0 }),
    ).toBe(false);
  });

  it("records the exit code and last server reason in Arabic", () => {
    expect(describeServerExit(7, "better-sqlite3 error")).toBe(
      "خادم Cashier خرج برمز 7؛ السبب: better-sqlite3 error",
    );
    expect(describeServerExit(1, "")).toContain("لا توجد رسالة خطأ");
  });
});
