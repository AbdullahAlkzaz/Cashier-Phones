// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OWNER_ONLY, PERMISSION_CATALOG } from "@cashier/shared";
import { Shell } from "../../components/Shell";
import { PermissionsProvider } from "../../lib/usePermissions";
import { EmployeesPage } from "./EmployeesPage";
import { permissionLabel } from "./permissionTree";

interface TestUser {
  id: number;
  name: string;
  role: "cashier" | "technician";
  is_active: boolean;
}

interface TestDevice {
  id: number;
  name: string;
  kind: string;
  paired_at: string;
  last_seen_at: string;
  revoked_at: string | null;
  is_current: boolean;
}

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());
const ownerState = vi.hoisted(() => ({ active: true }));

vi.mock("../../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    fields?: Array<{ path: string; message_ar: string }>;
    constructor(
      status: number,
      code: string,
      messageAr: string,
      _details?: unknown,
      fields?: Array<{ path: string; message_ar: string }>,
    ) {
      super(code);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
      this.fields = fields;
    }
  },
  hasOwnerToken: () => ownerState.active,
  clearOwnerToken: vi.fn(),
  onOwnerTokenChange: () => () => {},
  setOwnerToken: vi.fn(),
}));

vi.mock("../../lib/useOwner", () => ({
  useOwner: () => ({
    active: ownerState.active,
    request: async () => true,
    run: async <T,>(action: () => Promise<T>) => action(),
    close: vi.fn(),
  }),
}));

vi.mock("../../components/Toast", () => ({
  useToast: () => ({
    toast: (...args: unknown[]) => toastMock(...args),
    sound: "on",
    setSound: vi.fn(),
    testSound: vi.fn(),
  }),
}));

let users: TestUser[] = [];
let devices: TestDevice[] = [];

function calls(method: string, path: string) {
  return apiMock.mock.calls.filter(
    ([url, options]) =>
      url === path && (options as { method?: string } | undefined)?.method === method,
  );
}

function bodyOf(call: unknown[]) {
  return (call[1] as { body?: unknown } | undefined)?.body;
}

beforeEach(() => {
  apiMock.mockReset();
  toastMock.mockReset();
  HTMLElement.prototype.scrollTo = vi.fn();
  ownerState.active = true;
  users = [{ id: 1, name: "أحمد", role: "cashier", is_active: true }];
  devices = [
    {
      id: 1,
      name: "كاشير المحل الرئيسي",
      kind: "cashier_pc",
      paired_at: "2026-01-01T00:00:00.000Z",
      last_seen_at: "2026-01-02T00:00:00.000Z",
      revoked_at: null,
      is_current: true,
    },
    {
      id: 2,
      name: "الصيانة",
      kind: "repair_pc",
      paired_at: "2026-01-01T00:00:00.000Z",
      last_seen_at: "2026-01-02T00:00:00.000Z",
      revoked_at: null,
      is_current: false,
    },
    {
      id: 3,
      name: "جهاز قديم",
      kind: "cashier_pc",
      paired_at: "2025-01-01T00:00:00.000Z",
      last_seen_at: "2025-01-02T00:00:00.000Z",
      revoked_at: "2025-02-01T00:00:00.000Z",
      is_current: false,
    },
  ];
  window.confirm = vi.fn(() => true);
  apiMock.mockImplementation(
    async (url: string, options?: { method?: string; body?: unknown }) => {
      const method = options?.method ?? "GET";
      if (url === "/users" && method === "GET") return users.map((u) => ({ ...u }));
      if (url === "/users" && method === "POST") {
        const body = options?.body as Omit<TestUser, "id" | "is_active">;
        const created = { ...body, id: users.length + 1, is_active: true };
        users = [...users, created];
        return { id: created.id, name: created.name, role: created.role };
      }
      if (url === "/permissions/catalog")
        return {
          permissions: [...PERMISSION_CATALOG],
          owner_only: [...OWNER_ONLY],
          templates: { cashier: [], technician: [] },
        };
      if (url === "/users/1/permissions" && method === "GET")
        return { user_id: 1, permissions: [] };
      if (url === "/users/1/permissions" && method === "PUT") return options?.body;
      if (url === "/users/1/apply-template") return { user_id: 1, permissions: [] };
      if (url === "/devices" && method === "GET")
        return devices.map((device) => ({ ...device }));
      if (/^\/devices\/\d+$/.test(url) && method === "PATCH") {
        const id = Number(url.split("/")[2]);
        const body = options?.body as { name: string };
        devices = devices.map((device) =>
          device.id === id ? { ...device, name: body.name } : device,
        );
        return devices.find((device) => device.id === id);
      }
      if (/^\/devices\/\d+\/revoke$/.test(url) && method === "POST") {
        const id = Number(url.split("/")[2]);
        devices = devices.map((device) =>
          device.id === id
            ? { ...device, revoked_at: "2026-01-03T00:00:00.000Z" }
            : device,
        );
        return { ok: true };
      }
      if (url === "/pairing-codes" && method === "POST")
        return { code: "123456", expires_in: 300 };
      return {};
    },
  );
});

afterEach(cleanup);

describe("employees page", () => {
  it("shows field and summary errors for a short or mismatched PIN and sends nothing", async () => {
    const user = userEvent.setup();
    render(<EmployeesPage />);
    await screen.findByText("أحمد");
    await user.click(screen.getByRole("button", { name: "إضافة موظف" }));

    await user.type(screen.getByLabelText("اسم الموظف"), "محمد");
    await user.type(screen.getByLabelText("PIN من 4 إلى 6 أرقام"), "123");
    await user.type(screen.getByLabelText("تأكيد PIN"), "999");
    const submit = screen.getByRole("button", { name: "حفظ الموظف" });
    await user.click(submit);

    expect(await screen.findByText(/مشكلة لازم تتصلح/)).toBeTruthy();
    expect(
      (await screen.findAllByText("PIN يجب أن يكون من 4 إلى 6 أرقام")).length,
    ).toBeGreaterThan(0);
    expect((await screen.findAllByText("PIN غير مطابق")).length).toBeGreaterThan(0);
    expect(calls("POST", "/users")).toHaveLength(0);
    expect((submit as HTMLButtonElement).disabled).toBe(false);
  });

  it("adds an employee with ASCII PIN converted from Arabic digits", async () => {
    const user = userEvent.setup();
    render(<EmployeesPage />);
    await screen.findByText("أحمد");
    await user.click(screen.getByRole("button", { name: "إضافة موظف" }));

    fireEvent.change(screen.getByLabelText("اسم الموظف"), {
      target: { value: "محمد" },
    });
    fireEvent.change(screen.getByLabelText("الدور"), {
      target: { value: "technician" },
    });
    fireEvent.change(screen.getByLabelText("PIN من 4 إلى 6 أرقام"), {
      target: { value: "١٢٣٤" },
    });
    fireEvent.change(screen.getByLabelText("تأكيد PIN"), {
      target: { value: "1234" },
    });
    await user.click(screen.getByRole("button", { name: "حفظ الموظف" }));

    await waitFor(() =>
      expect(bodyOf(calls("POST", "/users")[0]!)).toMatchObject({
        name: "محمد",
        role: "technician",
        pin: "1234",
      }),
    );
    expect(await screen.findByText("محمد")).toBeTruthy();
  });

  it("saves permissions, selects tabs with the page check, and applies the template", async () => {
    const user = userEvent.setup();
    render(<EmployeesPage />);
    await screen.findByText("أحمد");
    await user.click(screen.getByRole("button", { name: /الصلاحيات/ }));
    await screen.findByText("صلاحيات أحمد");

    const pageCheck = (await screen.findByLabelText("المبيعات")) as HTMLInputElement;
    const group = pageCheck.closest("div.rounded-xl") as HTMLElement;
    const tabCheck = within(group).getByLabelText("قائمة المبيعات") as HTMLInputElement;
    expect(tabCheck.checked).toBe(false);
    await user.click(pageCheck);
    expect(tabCheck.checked).toBe(true);

    await user.click(screen.getByRole("button", { name: "حفظ الصلاحيات" }));
    await waitFor(() => {
      const put = calls("PUT", "/users/1/permissions")[0];
      expect(put).toBeTruthy();
      const saved = (bodyOf(put!) as { permissions: string[] }).permissions;
      expect(saved).toContain("page.sales");
      expect(saved).toContain("tab.sales.list");
      expect(saved.some((name) => (OWNER_ONLY as readonly string[]).includes(name))).toBe(
        false,
      );
    });

    await user.click(screen.getByRole("button", { name: "تطبيق القالب" }));
    expect(window.confirm).toHaveBeenCalled();
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(
          ([url, options]) =>
            url === "/users/1/apply-template" &&
            (options as { method?: string } | undefined)?.method === "POST",
        ),
      ).toBe(true),
    );
    for (const name of OWNER_ONLY)
      expect(screen.queryByText(permissionLabel(name))).toBeNull();
  });

  it("shows a 6-digit pairing code with a five-minute countdown", async () => {
    const user = userEvent.setup();
    render(<EmployeesPage />);
    await screen.findByText("أحمد");
    await user.click(screen.getByRole("tab", { name: "الأجهزة" }));
    await user.click(screen.getByRole("button", { name: "كود ربط جديد" }));

    expect(await screen.findByText("123456")).toBeTruthy();
    expect(screen.getByRole("timer").textContent).toMatch(/05:00/);
  });

  it("يمنع إلغاء الجهاز الحالي ويوضح السبب ويشرح معنى النوع", async () => {
    const user = userEvent.setup();
    render(<EmployeesPage />);
    await screen.findByText("أحمد");
    await user.click(screen.getByRole("tab", { name: "الأجهزة" }));
    expect(await screen.findByText("هذا الجهاز")).toBeTruthy();

    const row = screen.getByText("كاشير المحل الرئيسي").closest("tr") as HTMLElement;
    expect(within(row).getByText("جهاز بيع (كاونتر)")).toBeTruthy();
    const revoke = within(row).getByRole("button", { name: "إلغاء الجهاز" });
    expect((revoke as HTMLButtonElement).disabled).toBe(true);
    expect(revoke.getAttribute("title")).toContain("الجهاز الذي تستخدمه الآن");
    expect(within(row).getByText(/لا يمكن إلغاء الجهاز المستخدم حاليًا/)).toBeTruthy();
    await user.click(revoke);
    expect(calls("POST", "/devices/1/revoke")).toHaveLength(0);
  });

  it("يخفي الأجهزة الملغاة حتى يُطلب عرضها", async () => {
    const user = userEvent.setup();
    render(<EmployeesPage />);
    await screen.findByText("أحمد");
    await user.click(screen.getByRole("tab", { name: "الأجهزة" }));
    await screen.findByText("الصيانة");
    expect(screen.queryByText("جهاز قديم")).toBeNull();
    await user.click(screen.getByLabelText("عرض الملغاة"));
    expect(screen.getByText("جهاز قديم")).toBeTruthy();
  });

  it("يعيد تسمية الجهاز الحالي من نافذة تعديل", async () => {
    const user = userEvent.setup();
    render(<EmployeesPage />);
    await screen.findByText("أحمد");
    await user.click(screen.getByRole("tab", { name: "الأجهزة" }));
    const row = await screen.findByText("كاشير المحل الرئيسي");
    const actions = row.closest("tr") as HTMLElement;
    await user.click(within(actions).getByRole("button", { name: "تعديل الاسم" }));

    expect(screen.getByRole("dialog", { name: "تعديل اسم الجهاز" })).toBeTruthy();
    const input = screen.getByLabelText("اسم الجهاز");
    await user.clear(input);
    await user.type(input, "كاشير الواجهة");
    await user.click(screen.getByRole("button", { name: "حفظ الاسم" }));

    await waitFor(() =>
      expect(bodyOf(calls("PATCH", "/devices/1")[0]!)).toMatchObject({
        name: "كاشير الواجهة",
      }),
    );
    expect(await screen.findByText("كاشير الواجهة")).toBeTruthy();
  });

  it("يطلب تأكيدًا قبل إلغاء جهاز غير حالي", async () => {
    const user = userEvent.setup();
    render(<EmployeesPage />);
    await screen.findByText("أحمد");
    await user.click(screen.getByRole("tab", { name: "الأجهزة" }));
    const row = (await screen.findByText("الصيانة")).closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "إلغاء الجهاز" }));
    expect(window.confirm).toHaveBeenCalledWith("إلغاء جهاز الصيانة؟");
    await waitFor(() => expect(calls("POST", "/devices/2/revoke")).toHaveLength(1));
  });

  it("يفتح نافذة جانبية واحدة للإضافة والتعديل وإعادة PIN مع بقاء الجدول هو المحتوى الأساسي", async () => {
    const user = userEvent.setup();
    render(<EmployeesPage />);
    await screen.findByText("أحمد");
    expect(screen.getByRole("columnheader", { name: "الاسم" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "إضافة موظف" }));
    expect(screen.getByRole("dialog", { name: "إضافة موظف" })).toBeTruthy();
    expect(screen.getByLabelText("PIN من 4 إلى 6 أرقام")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "الاسم" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "إغلاق" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "تعديل" }));
    expect(screen.getByRole("dialog", { name: "تعديل الموظف: أحمد" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "إغلاق" }));

    await user.click(screen.getByRole("button", { name: "إعادة PIN" }));
    expect(screen.getByRole("dialog", { name: "إعادة تعيين PIN لـ أحمد" })).toBeTruthy();
    expect(screen.getByLabelText("PIN الجديد")).toBeTruthy();
  });

  it("يطلب تأكيدًا هادئًا قبل تعطيل الموظف ولا يرسل شيئًا عند الإلغاء", async () => {
    const user = userEvent.setup();
    render(<EmployeesPage />);
    await screen.findByText("أحمد");
    expect(screen.getByText("كاشير")).toBeTruthy();
    expect(screen.getByText("مفعّل")).toBeTruthy();

    vi.mocked(window.confirm).mockReturnValue(false);
    await user.click(screen.getByRole("button", { name: "تعطيل" }));
    expect(window.confirm).toHaveBeenCalledWith("هل تريد تعطيل هذا الموظف؟");
    expect(calls("PATCH", "/users/1")).toHaveLength(0);

    vi.mocked(window.confirm).mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "تعطيل" }));
    await waitFor(() =>
      expect(bodyOf(calls("PATCH", "/users/1")[0]!)).toMatchObject({ is_active: false }),
    );
  });

  it("keeps the employees nav visible without a session and hides it by permission", () => {
    const first = render(
      <Shell page="dashboard" onNavigate={vi.fn()} shopName="تجربة">
        <div />
      </Shell>,
    );
    expect(screen.getByRole("button", { name: "الموظفين" })).toBeTruthy();
    first.unmount();

    render(
      <PermissionsProvider permissions={["page.home"]} isOwner={false}>
        <Shell page="dashboard" onNavigate={vi.fn()} shopName="تجربة">
          <div />
        </Shell>
      </PermissionsProvider>,
    );
    expect(screen.queryByRole("button", { name: "الموظفين" })).toBeNull();
  });
});
