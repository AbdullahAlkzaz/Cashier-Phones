import { describe, expect, it } from "vitest";
import { describeConnection } from "../src/lib/connectionIndicator";

describe("describeConnection", () => {
  it("treats the shop network as the normal state", () => {
    expect(describeConnection("lan")).toEqual({ label: "متصل بشبكة المحل", tone: "ok", offline: false });
  });

  it("marks a remote connection without blocking", () => {
    const info = describeConnection("remote");
    expect(info.tone).toBe("remote");
    expect(info.offline).toBe(false);
  });

  it("flags no connection as offline", () => {
    const info = describeConnection("none");
    expect(info.tone).toBe("offline");
    expect(info.offline).toBe(true);
  });
});
