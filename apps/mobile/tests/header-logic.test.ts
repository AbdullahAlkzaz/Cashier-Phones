import { describe, expect, it } from "vitest";
import { describeConnection } from "../src/lib/connectionIndicator";
import { resolveAppHeaderScreen, connectionDotColor } from "../src/navigation/header";
import { MOBILE_SCREENS } from "../src/navigation/screens";

describe("resolveAppHeaderScreen", () => {
  it("maps known routes to screen title/icon from registry", () => {
    expect(resolveAppHeaderScreen("dashboard", MOBILE_SCREENS)).toEqual({ title: "الرئيسية", icon: "house" });
    expect(resolveAppHeaderScreen("suppliers", MOBILE_SCREENS)).toEqual({ title: "الموردين", icon: "users" });
    expect(resolveAppHeaderScreen("purchases", MOBILE_SCREENS)).toEqual({ title: "المشتريات", icon: "truck" });
  });

  it("returns more label for more route", () => {
    expect(resolveAppHeaderScreen("__more__", MOBILE_SCREENS)).toEqual({ title: "المزيد", icon: "ellipsis" });
  });

  it("falls back safely for unknown route", () => {
    const out = resolveAppHeaderScreen("unknown-route", MOBILE_SCREENS);
    expect(out.title.length).toBeGreaterThan(0);
    expect(out.icon.length).toBeGreaterThan(0);
  });
});

describe("connection dot mapping", () => {
  const palette = { ok: "g", remote: "b", offline: "r" };

  it("maps connection modes to tone/label/accessibility text", () => {
    expect(describeConnection("lan")).toEqual({ label: "متصل بشبكة المحل", tone: "ok", offline: false });
    expect(describeConnection("tailscale")).toEqual({ label: "متصل عن بعد (Tailscale)", tone: "remote", offline: false });
    expect(describeConnection("remote")).toEqual({ label: "متصل عن بعد", tone: "remote", offline: false });
    expect(describeConnection("none")).toEqual({ label: "غير متصل", tone: "offline", offline: true });
  });

  it("maps tone to dot color with safe fallback", () => {
    expect(connectionDotColor("ok", palette)).toBe("g");
    expect(connectionDotColor("remote", palette)).toBe("b");
    expect(connectionDotColor("offline", palette)).toBe("r");
    expect(connectionDotColor("wat" as any, palette)).toBe("r");
  });
});
