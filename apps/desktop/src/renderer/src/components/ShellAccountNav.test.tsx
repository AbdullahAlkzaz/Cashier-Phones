// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { Shell } from "./Shell";

vi.mock("../lib/api", () => ({
  api: vi.fn().mockResolvedValue({ total: 0 }),
}));

beforeAll(() => {
  // jsdom has no Element.scrollTo; Shell calls it on page change.
  Element.prototype.scrollTo = () => {};
});

afterEach(cleanup);

function renderShell(isOwner: boolean, permissions: string[]) {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={isOwner}>
      <Shell
        page="dashboard"
        onNavigate={() => {}}
        shopName="Alpha"
        user={{ name: "أحمد", role: "cashier" }}
        onLock={() => {}}
      >
        <div />
      </Shell>
    </PermissionsProvider>,
  );
}

describe("sidebar account entry", () => {
  it("shows حسابي to staff, with lock but no logout", () => {
    renderShell(false, ["page.home"]);
    expect(screen.getByRole("button", { name: "حسابي" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /قفل/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /خروج/ })).toBeNull();
  });

  it("hides حسابي from the owner", () => {
    renderShell(true, []);
    expect(screen.queryByRole("button", { name: "حسابي" })).toBeNull();
  });
});
