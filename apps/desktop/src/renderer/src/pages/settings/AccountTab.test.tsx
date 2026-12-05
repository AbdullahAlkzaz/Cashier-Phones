// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PermissionsProvider } from "../../lib/usePermissions";
import { AccountTab } from "./AccountTab";

afterEach(cleanup);

describe("account tab", () => {
  it("shows the owner role", () => {
    render(
      <PermissionsProvider permissions={[]} isOwner={true}>
        <AccountTab />
      </PermissionsProvider>,
    );
    expect(screen.getByText("مالك")).toBeTruthy();
  });

  it("shows the staff role and permission count", () => {
    render(
      <PermissionsProvider permissions={["page.settings", "tab.settings.account"]} isOwner={false}>
        <AccountTab />
      </PermissionsProvider>,
    );
    expect(screen.getByText("موظف")).toBeTruthy();
    expect(screen.getByText(/عدد الصلاحيات الممنوحة لك: 2/)).toBeTruthy();
  });

  it("explains when permissions are not enforced", () => {
    render(<AccountTab />);
    expect(screen.getByText(/نظام الصلاحيات غير مفعّل حاليًا/)).toBeTruthy();
  });
});
