// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RepairsPage, AddPart } from "./RepairsPage";
import { Shell } from "../components/Shell";
import { PermissionsProvider } from "../lib/usePermissions";

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    constructor(status: number, code: string, messageAr: string) {
      super(code);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
    }
  },
}));

vi.mock("../components/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const CASHIER = [
  "page.repairs",
  "action.repair.intake",
  "action.repair.decidePrice",
  "action.repair.deliver",
  "action.repair.collectPayment",
  "action.print.repair",
  "view.repairs.all",
];
const TECHNICIAN = [
  "page.repairs",
  "action.repair.work",
  "action.repair.status",
  "action.repair.addPart",
  "action.repair.requestPrice",
  "action.print.repair",
];

const row = {
  id: 1,
  number: 7,
  customer_name: "أحمد",
  customer_phone: "01012345678",
  device_model: "A15",
  fault: "شاشة مكسورة",
  status: "received",
  estimated_price: null,
  final_price: null,
  received_at: "2026-11-28T10:00:00Z",
  deposits_paid: 0,
};
const ticket = {
  ...row,
  accessories: null,
  lock_code: null,
  lock_type: "none",
  notes: null,
  ready_at: null,
  delivered_at: null,
  cancelled_at: null,
  cancel_reason: null,
  refunded: 0,
  final_paid: 0,
  parts_price: 0,
  parts: [],
  payments: [],
  price_requests: [],
};

beforeEach(() => {
  Element.prototype.scrollTo = vi.fn();
  apiMock.mockReset();
  apiMock.mockImplementation(async (url: string, options?: { method?: string }) => {
    const u = String(url);
    if (u.startsWith("/accounts/payment-methods"))
      return [{ code: "repair", name: "خزنة الصيانة", type: "cash" }];
    if (u.startsWith("/repairs?")) {
      const readyBadge =
        u.includes("status=ready") && /(?:[?&])page_size=1(?:&|$)/.test(u);
      return {
        items: readyBadge ? [] : [row],
        total: readyBadge ? 3 : 1,
        page: 1,
        page_size: readyBadge ? 1 : 10,
      };
    }
    if (u.startsWith("/products?")) return {
      items: [{ id: 9, name: "شاشة", sale_price: 40000, qty: 5 }],
      total: 1,
      page: 1,
      page_size: 8,
    };
    if (u === "/repairs" && options?.method === "POST") return ticket;
    if (u === "/repairs/1") return ticket;
    if (u.includes("/parts") || u.includes("/deposit")) return ticket;
    return {};
  });
});
afterEach(cleanup);

function renderPage(permissions: string[]) {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={false}>
      <RepairsPage />
    </PermissionsProvider>,
  );
}

async function openTicket(user: ReturnType<typeof userEvent.setup>) {
  const open = await screen.findByRole("button", { name: "فتح" });
  await user.click(open);
  expect(await screen.findByText(/تذكرة صيانة #7/)).toBeTruthy();
}

describe("تدفق الصيانة حسب الصلاحيات", () => {
  it("الكاشير لا يرى بدء الصيانة ولا قسم القطع", async () => {
    const user = userEvent.setup();
    renderPage(CASHIER);
    expect(await screen.findByRole("tab", { name: "جاهزة (3)" })).toBeTruthy();
    await openTicket(user);
    expect(screen.queryByRole("button", { name: "بدء الصيانة" })).toBeNull();
    expect(screen.queryByText("القطع المستخدمة")).toBeNull();
    // ويسمح له بالعربون والتسليم وتعديل السعر.
    expect(screen.getByRole("button", { name: "عربون" })).toBeTruthy();
    // الكاشير يراها في ترويسة التذكرة/القائمة
    const priceButton = screen.getByRole("button", {
      name: /تحديد السعر/,
    });
    expect(priceButton).toBeTruthy();
  });

  it("الفني لا يرى العربون ولا التسليم، ويرى طلب السعر والقطع", async () => {
    const user = userEvent.setup();
    renderPage(TECHNICIAN);
    await waitFor(() => {
      expect(
        apiMock.mock.calls.some(([u]) => String(u).includes("status=work")),
      ).toBe(true);
    });
    await openTicket(user);
    expect(screen.queryByRole("button", { name: "عربون" })).toBeNull();
    expect(screen.queryByRole("button", { name: "تسليم للعميل" })).toBeNull();
    // الفني يراها حسب الصلاحيات
    const priceButton = screen.getByRole("button", {
      name: /تحديد السعر/,
    });
    expect(priceButton).toBeTruthy();
    expect(screen.getByText("القطع المستخدمة")).toBeTruthy();
  });

  it("بعد حفظ التذكرة تظهر نافذة العربون فورًا، و«بدون عربون» تقفلها", async () => {
    const user = userEvent.setup();
    const { container } = renderPage(CASHIER);
    await user.click(await screen.findByRole("button", { name: "استلام جهاز" }));
    await user.type(container.querySelector("#customer_name")!, "أحمد");
    await user.type(container.querySelector("#customer_phone")!, "01012345678");
    await user.type(container.querySelector("#device_model")!, "A15");
    await user.type(container.querySelector("#fault")!, "شاشة مكسورة");
    await user.click(screen.getByRole("button", { name: "حفظ التذكرة" }));

    const dialog = await screen.findByRole("dialog", { name: "العربون" });
    expect(within(dialog).getByText("مبلغ العربون (ج)")).toBeTruthy();
    expect(within(dialog).getByText("تسجيل العربون")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "بدون عربون" }));
    expect(screen.queryByRole("dialog", { name: "العربون" })).toBeNull();
  });

  it("شارة الصيانة تعرض عدد الأجهزة الجاهزة", async () => {
    render(
      <PermissionsProvider permissions={CASHIER} isOwner={false}>
        <Shell page="repairs" onNavigate={vi.fn()} shopName="Cashier">
          <div />
        </Shell>
      </PermissionsProvider>,
    );
    expect(await screen.findByText("3")).toBeTruthy();
  });

  it("تعديل السعر يفتح نافذة سعر مستقلة، وتعديل البيانات نافذة بيانات بلا أسعار", async () => {
    const user = userEvent.setup();
    renderPage(CASHIER);
    await openTicket(user);

    // «تعديل السعر» opens the price dialog only.
    await user.click(screen.getByRole("button", {
      name: /تحديد السعر/,
    }));
    const dialogs = await screen.findAllByRole("dialog");
    expect(dialogs.length).toBeGreaterThan(0);
    expect(screen.getByText(/السعر الحالي المتفق عليه/)).toBeTruthy();

    // «تعديل البيانات» opens the data modal without any price field and without history.
    await user.click(screen.getByRole("button", {
      name: /تعديل البيانات/,
    }));
    const dataModal = await screen.findByText("تعديل بيانات التذكرة");
    expect(dataModal).toBeTruthy();
    expect(screen.queryByLabelText("السعر التقديري (ج)")).toBeNull();
    expect(screen.queryByLabelText("السعر النهائي (ج)")).toBeNull();
    expect(screen.queryByText("تذاكر سابقة لنفس الرقم")).toBeNull();
  });

  it("القطع تُضاف بثلاثة مصادر: مخزون، مع الجهاز، من الخارج", async () => {
    const user = userEvent.setup();
    render(
      <PermissionsProvider permissions={TECHNICIAN} isOwner={false}>
        <AddPart ticketId={1} fullView={false} onAdded={vi.fn()} />
      </PermissionsProvider>,
    );
    expect(screen.getByRole("button", { name: "من المخزون" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "مع الجهاز (من العميل)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "من الخارج" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "مع الجهاز (من العميل)" }));
    await user.type(screen.getByLabelText("اسم القطعة"), "كفر مع الجهاز");
    await user.click(screen.getByRole("button", { name: "إضافة القطعة" }));
    await waitFor(() => {
      const call = apiMock.mock.calls.find(([u, o]) => u === "/repairs/1/parts" && o?.method === "POST");
      expect(call).toBeTruthy();
    });
    const customerBody = apiMock.mock.calls.find(
      ([u, o]) => u === "/repairs/1/parts" && o?.method === "POST",
    )![1].body as Record<string, unknown>;
    expect(customerBody).toMatchObject({ source: "customer", description: "كفر مع الجهاز" });
    expect(customerBody).not.toHaveProperty("unit_cost");
    expect(customerBody).not.toHaveProperty("unit_price");

    apiMock.mockClear();
    await user.click(screen.getByRole("button", { name: "من الخارج" }));
    await user.type(screen.getByLabelText("وصف القطعة"), "لحام");
    await user.click(screen.getByRole("button", { name: "إضافة القطعة" }));
    await waitFor(() => {
      expect(
        apiMock.mock.calls.find(([u, o]) => u === "/repairs/1/parts" && o?.method === "POST"),
      ).toBeTruthy();
    });
    const externalBody = apiMock.mock.calls.find(
      ([u, o]) => u === "/repairs/1/parts" && o?.method === "POST",
    )![1].body as Record<string, unknown>;
    expect(externalBody).toMatchObject({ source: "external", description: "لحام" });
    expect(externalBody).not.toHaveProperty("unit_cost");
  });
});
