// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { OPEN_SEARCH_EVENT } from "../lib/searchTargets";
import { Shell, type PageKey } from "./Shell";

vi.mock("../lib/api", () => ({
  api: vi.fn(async () => ({ total: 0 })),
}));

beforeAll(() => {
  if (!Element.prototype.scrollTo) {
    Element.prototype.scrollTo = (() => {}) as typeof Element.prototype.scrollTo;
  }
});

afterEach(() => {
  cleanup();
});

function renderShell(page: PageKey) {
  render(
    <PermissionsProvider permissions={["page.home", "page.sales"]} isOwner={false}>
      <Shell page={page} onNavigate={vi.fn()} shopName="Alpha" user={null}>
        <div>content</div>
      </Shell>
    </PermissionsProvider>,
  );
}

describe("Shell search button", () => {
  it("is hidden on the dashboard, which has its own search field", () => {
    renderShell("dashboard");
    expect(screen.queryByRole("button", { name: "بحث عام" })).toBeNull();
  });

  it("is shown on the other pages", () => {
    renderShell("sales");
    expect(screen.getByRole("button", { name: "بحث عام" })).toBeTruthy();
  });

  it("asks the app to open the search", () => {
    renderShell("sales");
    const handler = vi.fn();
    window.addEventListener(OPEN_SEARCH_EVENT, handler);
    fireEvent.click(screen.getByRole("button", { name: "بحث عام" }));
    window.removeEventListener(OPEN_SEARCH_EVENT, handler);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
