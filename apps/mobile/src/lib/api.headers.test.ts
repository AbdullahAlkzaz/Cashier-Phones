import { describe, expect, it } from "vitest";
import { buildHeaders } from "./api";

describe("buildHeaders", () => {
  it("does not send x-access-key when a device token is present", () => {
    const headers = buildHeaders({
      accessKey: "LANKEY",
      deviceToken: "device-token",
      deviceName: "جوال",
    });

    expect(headers["x-device-token"]).toBe("device-token");
    expect(headers["x-access-key"]).toBeUndefined();
  });

  it("sends x-access-key only for pre-pair requests with no device token", () => {
    const headers = buildHeaders({
      accessKey: "LANKEY",
      deviceToken: "",
      deviceName: "جوال",
    });

    expect(headers["x-access-key"]).toBe("LANKEY");
  });

  it("never invents an access key when none is stored", () => {
    const headers = buildHeaders({
      accessKey: "",
      deviceToken: "device-token",
      deviceName: "جوال",
    });

    expect(headers["x-access-key"]).toBeUndefined();
  });
});
