import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";
import { replaceUserPermissions } from "../src/repositories/authRepository.js";
import { cairoDate, cairoDayRange } from "../src/services/cairoTime.js";
import { getReportsContext, resolvePeriod } from "../src/services/reportsService.js";
import { freshDb } from "../src/testUtils.js";

const PASSWORD = "superpass1";
const PIN = "1234";
let now = 1_700_000_000_000;
const clock = () => now;

async function make() {
  const db = freshDb();
  const sessions = new OwnerSessions(clock);
  const app = await buildApp({ db, sessions, authClock: clock });
  const { lanKey } = await authService.setupOwner(db, PASSWORD);
  const users = new UsersService(db, clock);
  const devices = new DevicesService(db, clock);
  const staffSessions = new UserSessions(db, clock);
  return { db, app, sessions, users, devices, staffSessions, lanKey };
}

describe("reports context / resolvePeriod", () => {
  it("resolvePeriod returns Cairo-day UTC bounds for a period crossing Cairo midnight", () => {
    // 2026-11-29 Cairo winter day: 2026-11-28 22:00:00Z -> 2026-11-29 22:00:00Z (UTC+2)
    const p = resolvePeriod("2026-11-29", "2026-11-30");
    const from = cairoDayRange("2026-11-29").from;
    const to = cairoDayRange("2026-11-30").to;
    expect(p).toEqual({ from: "2026-11-29", to: "2026-11-30", fromUtc: from, toUtc: to });
    expect(p.fromUtc).toBe("2026-11-28 22:00:00");
    expect(p.toUtc).toBe("2026-11-30 22:00:00");
  });

  it("resolvePeriod handles a DST change day (spring forward, midnight skipped)", () => {
    // Egypt DST spring-forward 2026-04-24: starts 22:00 UTC (UTC+2), next day starts 21:00 UTC (UTC+3).
    const p = resolvePeriod("2026-04-24", "2026-04-24");
    expect(p.fromUtc).toBe("2026-04-23 22:00:00");
    expect(p.toUtc).toBe("2026-04-24 21:00:00");
  });

  it("resolvePeriod handles DST fall-back day (25-hour day)", () => {
    // Egypt DST fall-back 2026-10-29: starts 21:00 UTC (UTC+3), next day starts 22:00 UTC (UTC+2).
    const p = resolvePeriod("2026-10-29", "2026-10-29");
    expect(p.fromUtc).toBe("2026-10-28 21:00:00");
    expect(p.toUtc).toBe("2026-10-29 22:00:00");
  });

  it("resolvePeriod rejects invalid ranges", () => {
    expect(() => resolvePeriod("2026-11-30", "2026-11-29")).toThrow();
    expect(() => resolvePeriod("2026-01-01", "2027-01-05")).toThrow(); // > 366 days
    expect(() => resolvePeriod("2026/01/01", "2026-01-02")).toThrow();
  });

  it("getReportsContext returns Cairo today and month boundaries", () => {
    const ctx = getReportsContext(new Date("2026-11-29T22:30:00Z")); // Cairo is 2026-11-30
    expect(ctx.today).toBe("2026-11-30");
    expect(ctx.current_month).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(ctx.previous_month).toEqual({ from: "2026-10-01", to: "2026-10-31" });
  });

  it("owner gets correct today from /api/v1/reports/context", async () => {
    const { app, sessions } = await make();
    const token = sessions.create().token;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/reports/context",
      headers: { "x-owner-token": token },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      today: string;
      current_month: { from: string; to: string };
      previous_month: { from: string; to: string };
    };
    expect(body.today).toBe(cairoDate());
    expect(body.current_month.from).toMatch(/^\d{4}-\d{2}-01$/);
    expect(body.previous_month.from).toMatch(/^\d{4}-\d{2}-01$/);
  });

  it("non-owner without page.reports is rejected", async () => {
    const { db, app, users, devices, staffSessions, lanKey } = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const user = await users.create({ name: "كاشير", role: "cashier", pin: PIN }, {});
    replaceUserPermissions(db, user.id, ["page.home", "page.sales"]);

    const code = devices.createPairingCode("cashier_pc", {});
    const paired = devices.pair({ code: code.code, name: "كاشير", lanKey }, true, {});
    const session = staffSessions.create(user.id, paired.device_id);

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/reports/context",
      headers: {
        "x-device-token": paired.token,
        "x-session-token": session.token,
      },
    });
    expect(res.statusCode).toBe(403);
  });
});
