// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TicketForm } from "./IntakeForm";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

vi.mock("../../components/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

function mockApi(overrides?: { search?: (path: string) => unknown; create?: unknown }) {
  apiMock.mockImplementation((path: string, opts?: any) => {
    const p = String(path);
    if (p.startsWith("/device-catalog/search")) {
      if (overrides?.search) return Promise.resolve(overrides.search(p));
      return Promise.resolve({ items: [] });
    }
    if (p.startsWith("/repairs?")) return Promise.resolve({ items: [], page: 1, page_size: 5, total: 0 });
    if (p === "/repairs" && opts?.method === "POST") return Promise.resolve(overrides?.create ?? { id: 1, number: 1 });
    return Promise.resolve({ items: [] });
  });
}

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("رقم التليفون"), "01012345678");
  await user.type(screen.getByLabelText("اسم العميل"), "أحمد");
  await user.type(screen.getByLabelText("العطل"), "شاشة مكسورة");
}

describe("IntakeForm device catalog", () => {
  beforeEach(() => {
    apiMock.mockReset();
  });

  it("shows suggestions for Arabic/English typing and sends catalog_model_id on selection", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    mockApi({
      search: (path) => {
        const q = decodeURIComponent(path.split("q=")[1]?.split("&")[0] ?? "");
        if (q.includes("ايفون") || q.toLowerCase().includes("iphone")) {
          return { items: [{ model_id: 7, brand: "Apple", model: "iPhone 15 Pro", device_type: "phone", release_year: 2023, label: "Apple iPhone 15 Pro" }] };
        }
        return { items: [] };
      },
    });

    render(<TicketForm busy={false} submitLabel="حفظ التذكرة" onCancel={vi.fn()} onSubmit={onSubmit} />);

    const modelInput = screen.getByLabelText("موديل الجهاز") as HTMLInputElement;
    await user.type(modelInput, "iphone 15");
    await screen.findByRole("option", { name: "Apple iPhone 15 Pro" });
    await user.click(screen.getByRole("option", { name: "Apple iPhone 15 Pro" }));
    expect(modelInput.value).toBe("Apple iPhone 15 Pro");

    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "حفظ التذكرة" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]![0].catalog_model_id).toBe(7);
    expect(onSubmit.mock.calls[0]![0].device_model).toBe("Apple iPhone 15 Pro");
  });

  it("يحافظ على catalog_model_id بعد الاختيار ثم change متأخر (>400ms) باختلاف تطبيع بسيط", async () => {
    const user = userEvent.setup();
    mockApi({
      search: () => ({ items: [{ model_id: 7, brand: "Apple", model: "iPhone 15 Pro", device_type: "phone", release_year: 2023, label: "Apple iPhone 15 Pro" }] }),
    });

    render(<TicketForm busy={false} submitLabel="حفظ التذكرة" onCancel={vi.fn()} onCreated={vi.fn()} />);

    const modelInput = screen.getByLabelText("موديل الجهاز") as HTMLInputElement;
    await user.type(modelInput, "iphone");
    const option = await screen.findByRole("option", { name: "Apple iPhone 15 Pro" });

    // اختيار بالماوس: mouseDown على الاقتراح (يمنع blur) ثم click ثم blur على الحقل
    fireEvent.mouseDown(option);
    fireEvent.click(option);
    fireEvent.blur(modelInput);
    expect(modelInput.value).toBe("Apple iPhone 15 Pro");

    // تأخير >400ms ثم change بنفس القيمة مع اختلاف تطبيع بسيط (مسافة زائدة)
    await new Promise((r) => setTimeout(r, 450));
    fireEvent.change(modelInput, { target: { value: "Apple iPhone 15 Pro " } });
    expect(modelInput.value.trim()).toBe("Apple iPhone 15 Pro");

    fireEvent.change(screen.getByLabelText("رقم التليفون"), { target: { value: "01012345678" } });
    fireEvent.change(screen.getByLabelText("اسم العميل"), { target: { value: "أحمد" } });
    fireEvent.change(screen.getByLabelText("العطل"), { target: { value: "شاشة مكسورة" } });
    await user.click(screen.getByRole("button", { name: "حفظ التذكرة" }));

    await waitFor(() => {
      const createCall = apiMock.mock.calls.find(([p, o]: any[]) => String(p) === "/repairs" && o?.method === "POST");
      expect(createCall).toBeTruthy();
      expect(createCall?.[1].body.catalog_model_id).toBe(7);
    });
  });

  it("clears catalog_model_id when user edits text after selection", async () => {
    const user = userEvent.setup();
    mockApi({
      search: () => ({ items: [{ model_id: 7, brand: "Apple", model: "iPhone 15 Pro", device_type: "phone", release_year: 2023, label: "Apple iPhone 15 Pro" }] }),
    });

    render(<TicketForm busy={false} submitLabel="حفظ التذكرة" onCancel={vi.fn()} onCreated={vi.fn()} />);

    const modelInput = screen.getByLabelText("موديل الجهاز") as HTMLInputElement;
    await user.type(modelInput, "iphone");
    await user.click(await screen.findByRole("option", { name: "Apple iPhone 15 Pro" }));
    expect(modelInput.value).toBe("Apple iPhone 15 Pro");

    await user.type(modelInput, " Max");
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "حفظ التذكرة" }));

    await waitFor(() => {
      const createCall = apiMock.mock.calls.find(([p, o]: any[]) => String(p) === "/repairs" && o?.method === "POST");
      expect(createCall).toBeTruthy();
      expect(createCall?.[1].body.catalog_model_id).toBeUndefined();
      expect(createCall?.[1].body.device_model).toContain("Apple iPhone 15 Pro");
    });
  });

  it("allows manual typing without selection and still saves", async () => {
    const user = userEvent.setup();
    mockApi({ search: () => ({ items: [] }) });

    render(<TicketForm busy={false} submitLabel="حفظ التذكرة" onCancel={vi.fn()} onCreated={vi.fn()} />);

    await user.type(screen.getByLabelText("موديل الجهاز"), "جهاز قديم جدا");
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "حفظ التذكرة" }));

    await waitFor(() => {
      const createCall = apiMock.mock.calls.find(([p, o]: any[]) => String(p) === "/repairs" && o?.method === "POST");
      expect(createCall).toBeTruthy();
      expect(createCall?.[1].body.catalog_model_id).toBeUndefined();
      expect(createCall?.[1].body.device_model).toBe("جهاز قديم جدا");
    });
  });

  it("endpoint failure does not block save", async () => {
    const user = userEvent.setup();
    apiMock.mockImplementation((path: string, opts?: any) => {
      const p = String(path);
      if (p.startsWith("/device-catalog/search")) return Promise.reject(new Error("network"));
      if (p.startsWith("/repairs?")) return Promise.resolve({ items: [], page: 1, page_size: 5, total: 0 });
      if (p === "/repairs" && opts?.method === "POST") return Promise.resolve({ id: 1, number: 1 });
      return Promise.resolve({ items: [] });
    });

    render(<TicketForm busy={false} submitLabel="حفظ التذكرة" onCancel={vi.fn()} onCreated={vi.fn()} />);

    await user.type(screen.getByLabelText("موديل الجهاز"), "iPhone 11");
    // no crash, can still save
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "حفظ التذكرة" }));

    await waitFor(() => {
      const createCall = apiMock.mock.calls.find(([p, o]: any[]) => String(p) === "/repairs" && o?.method === "POST");
      expect(createCall).toBeTruthy();
      expect(createCall?.[1].body.device_model).toBe("iPhone 11");
    });
  });

  it("debounces search (waits before requesting)", async () => {
    const user = userEvent.setup();
    mockApi({ search: () => ({ items: [{ model_id: 9, brand: "Apple", model: "iPhone 11", device_type: "phone", release_year: 2019, label: "Apple iPhone 11" }] }) });

    render(<TicketForm busy={false} submitLabel="حفظ التذكرة" onCancel={vi.fn()} onCreated={vi.fn()} />);
    const modelInput = screen.getByLabelText("موديل الجهاز") as HTMLInputElement;
    await user.type(modelInput, "ip");

    // before debounce window ends there should be no search call
    await new Promise((r) => setTimeout(r, 100));
    const before = apiMock.mock.calls.filter(([p]: any[]) => String(p).startsWith("/device-catalog/search"));
    expect(before.length).toBe(0);

    await waitFor(() => {
      const after = apiMock.mock.calls.filter(([p]: any[]) => String(p).startsWith("/device-catalog/search"));
      expect(after.length).toBe(1);
    });
  });

  it("ignores stale responses (race)", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (v: any) => void;
    const first = new Promise((r) => { resolveFirst = r; });
    const calls: string[] = [];

    apiMock.mockImplementation((path: string, opts?: any) => {
      const p = String(path);
      if (p.startsWith("/device-catalog/search")) {
        calls.push(p);
        if (calls.length === 1) return first;
        return Promise.resolve({ items: [{ model_id: 2, brand: "Samsung", model: "Galaxy S24", device_type: "phone", release_year: 2024, label: "Samsung Galaxy S24" }] });
      }
      if (p.startsWith("/repairs?")) return Promise.resolve({ items: [], page: 1, page_size: 5, total: 0 });
      if (p === "/repairs" && opts?.method === "POST") return Promise.resolve({ id: 1, number: 1 });
      return Promise.resolve({ items: [] });
    });

    render(<TicketForm busy={false} submitLabel="حفظ التذكرة" onCancel={vi.fn()} onCreated={vi.fn()} />);
    const modelInput = screen.getByLabelText("موديل الجهاز") as HTMLInputElement;

    await user.type(modelInput, "iphone");
    await waitFor(() => expect(calls.length).toBe(1));

    await user.clear(modelInput);
    await user.type(modelInput, "samsung");
    await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(2));
    await screen.findByRole("option", { name: "Samsung Galaxy S24" });

    // late stale response must not overwrite
    resolveFirst({ items: [{ model_id: 1, brand: "Apple", model: "iPhone 15 Pro", device_type: "phone", release_year: 2023, label: "Apple iPhone 15 Pro" }] });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("option", { name: "Apple iPhone 15 Pro" })).toBeNull();
    expect(screen.getByRole("option", { name: "Samsung Galaxy S24" })).toBeTruthy();
  });
});
