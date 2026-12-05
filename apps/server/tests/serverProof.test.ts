import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { migrate, openDb } from "../src/db/index.js";
import { DevicesService } from "../src/services/devicesService.js";

const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const mac = (k: string, m: string) => createHmac("sha256", k).update(m).digest("hex");
const nonce = "a".repeat(32);

describe("server identity proof", () => {
  it("answers a paired device and refuses an unknown token", () => {
    const db = openDb(":memory:");
    migrate(db);
    const devices = new DevicesService(db);
    const { code } = devices.createPairingCode("mobile", {});
    const { token } = devices.pair({ code, name: "phone" }, false, {});

    expect(devices.proveIdentity(nonce, mac(hash(token), `client:${nonce}`))).toBe(
      mac(hash(token), `server:${nonce}`),
    );
    expect(devices.proveIdentity(nonce, mac(hash("other"), `client:${nonce}`))).toBeNull();
    db.close();
  });
});
