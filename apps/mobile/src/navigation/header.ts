import type { MobileScreenDef } from "./screens";
import { MORE_ROUTE } from "./nav";
import type { ConnectionTone } from "../lib/connectionIndicator";

export function resolveAppHeaderScreen(
  route: string,
  screens: readonly MobileScreenDef[],
): { title: string; icon: string } {
  if (route === MORE_ROUTE) return { title: "المزيد", icon: "ellipsis" };
  const found = screens.find((s) => s.route === route);
  if (found) return { title: found.title, icon: found.icon };
  // Safe fallback (should not happen for known routes).
  return { title: "كاشير موبايل", icon: "house" };
}

export function connectionDotColor(
  tone: ConnectionTone,
  palette: { ok: string; remote: string; offline: string },
): string {
  if (tone === "ok") return palette.ok;
  if (tone === "remote") return palette.remote;
  return palette.offline;
}
