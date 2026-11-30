import { describe, expect, it } from "vitest";
import { DevicesService } from "../src/services/devicesService.js";
import { freshDb } from "../src/testUtils.js";

describe("local Cashier PC device", () => {
  it("reuses one device row when the main-process token changes", () => {
    const db = freshDb();
    const devices = new DevicesService(db, () => 1_000_000_000_000);

    const first = devices.ensureLocal("token-1");
    const second = devices.ensureLocal("token-2");
    const third = devices.ensureLocal("token-2");

    expect(second.id).toBe(first.id);
    expect(third.id).toBe(first.id);
    expect((db.prepare("SELECT COUNT(*) AS n FROM devices").get() as { n: number }).n).toBe(1);
    db.close();
  });
});
