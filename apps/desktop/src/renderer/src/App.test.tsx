// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AuthenticatedApp } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";

const authState = vi.hoisted(() => ({ value: null as any }));

vi.mock("./lib/useAuth", () => ({
  AuthProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
  useAuth: () => authState.value,
}));
vi.mock("./lib/api", () => ({ api: vi.fn(async () => ({})) }));
vi.mock("./components/Shell", () => ({
  Shell: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  PAGE_PERMISSIONS: {},
}));
vi.mock("./pages/HomePage", () => ({ HomePage: () => <div>الصفحة الرئيسية</div> }));
vi.mock("./pages/SalesDashboard", () => ({ SalesDashboard: () => <div>لوحة المبيعات</div> }));

function authMe(
  user: { id: number; name: string; role: string } | null,
  isOwner: boolean,
) {
  return {
    status: "ready",
    me: {
      user,
      device: { id: 1, name: "جهاز الكاشير", kind: "cashier_pc" },
      permissions: [],
      is_owner: isOwner,
      auto_lock_minutes: 0,
    },
    pairingNeeded: false,
    locked: false,
    refresh: vi.fn(async () => {}),
    login: vi.fn(async () => {}),
    pair: vi.fn(async () => {}),
    lock: vi.fn(async () => {}),
    unlock: vi.fn(async () => {}),
    logout: vi.fn(async () => {}),
  };
}

type SetPage = (page: any) => void;
type SetId = (id: any) => void;

function renderApp(page: "dashboard" | "sales" | "sales-new" | "sales-returns") {
  const setPage: SetPage = vi.fn((_page: any) => {});
  const setSaleReturnId: SetId = vi.fn((_id: any) => {});
  const view = render(
    <AuthenticatedApp
      shopName="متجر التجربة"
      page={page}
      setPage={setPage}
      purchaseSupplierId={null}
      setPurchaseSupplierId={vi.fn()}
      supplierFocusId={null}
      setSupplierFocusId={vi.fn()}
      saleReturnId={null}
      setSaleReturnId={setSaleReturnId}
    />,
  );
  return { rerender: view.rerender, setPage, setSaleReturnId };
}

function nextApp(
  page: "dashboard" | "sales" | "sales-new" | "sales-returns",
  setPage: SetPage,
  setSaleReturnId: SetId,
) {
  return (
    <AuthenticatedApp
      shopName="متجر التجربة"
      page={page}
      setPage={setPage}
      purchaseSupplierId={null}
      setPurchaseSupplierId={vi.fn()}
      supplierFocusId={null}
      setSupplierFocusId={vi.fn()}
      saleReturnId={null}
      setSaleReturnId={setSaleReturnId}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("استقرار ترتيب الـ hooks في التطبيق", () => {
  it("لا يوجد خطأ hooks عند تغيير المستخدم: بلا مستخدم → مالك → موظف", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    authState.value = authMe(null, false);
    const { rerender, setPage, setSaleReturnId } = renderApp("dashboard");
    expect(await screen.findByText("أدخل رمز الدخول للمتابعة")).toBeTruthy();

    authState.value = authMe({ id: 1, name: "المالك", role: "owner" }, true);
    expect(() => rerender(nextApp("sales", setPage, setSaleReturnId))).not.toThrow();
    expect(await screen.findByText("لوحة المبيعات")).toBeTruthy();

    window.dispatchEvent(new CustomEvent("cashier:navigate-sales-form"));
    expect(setPage).toHaveBeenCalledWith("sales-new");

    authState.value = authMe({ id: 2, name: "كاشير", role: "cashier" }, false);
    expect(() => rerender(nextApp("sales", setPage, setSaleReturnId))).not.toThrow();
    expect(screen.getByText("لوحة المبيعات")).toBeTruthy();

    const logs = errorSpy.mock.calls.flat().join(" ");
    expect(logs).not.toMatch(/Rendered more hooks|change in the order of Hooks/i);
  });

  it("لا يضيف ErrorBoundary أي عنصر DOM في الحالة العادية", () => {
    const { container } = render(
      <ErrorBoundary>
        <div data-testid="child" />
      </ErrorBoundary>,
    );
    expect(container.childElementCount).toBe(1);
    expect(container.firstElementChild?.getAttribute("data-testid")).toBe("child");
    expect(container.innerHTML).toBe('<div data-testid="child"></div>');
  });

  it("زر إعادة التحميل يظهر عند خطأ الجذر ولا يبيّض التطبيق", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reload = vi.fn();
    function Boom(): never {
      throw new Error("فشل عرض تجريبي");
    }
    render(
      <ErrorBoundary retryLabel="إعادة تحميل" onRetry={reload}>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert").textContent).toContain("حدث خطأ في عرض الصفحة");
    fireEvent.click(screen.getByRole("button", { name: "إعادة تحميل" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
