import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (relative: string) =>
  readFileSync(resolve(process.cwd(), "src/renderer/src", relative), "utf8");

describe("Static guard — UI redesign without data or date changes", () => {
  it("يوفّر ملف الواجهة المشتركة كل المكوّنات المطلوبة", () => {
    const ui = read("components/ui.tsx");
    for (const name of [
      "export function StatCard",
      "export function ChartCard",
      "export function LineAreaChart",
      "export function BarChart",
      "export function PeriodFilter",
      "export function Drawer",
      "export const CHART_PALETTE",
    ])
      expect(ui.includes(name), `ui.tsx must export ${name}`).toBe(true);
    expect(ui.includes('key={`hit-${p.t}-${p.v}`}')).toBe(false);
    expect(ui.includes('key={`hit-${i}-${pointIndex}`}')).toBe(true);
  });

  it("يستبدل رحلة الأسعار القديمة ولا يقرأ تاريخ الجهاز", () => {
    const profile = read("pages/ProductProfile.tsx");
    for (const name of ["ChartCard", "LineAreaChart", "StatCard", "onPeriodChange={setPeriod}"])
      expect(profile.includes(name), `ProductProfile must use ${name}`).toBe(true);
    expect(profile.includes("function PriceChart")).toBe(false);
    expect(profile.includes("new Date()")).toBe(false);
    expect(profile.includes("Date.now(")).toBe(false);
  });

  it("يجعل الجدول هو المحتوى الأساسي مع نافذة جانبية واحدة", () => {
    const employees = read("pages/employees/EmployeesPage.tsx");
    expect(employees.includes("<Drawer")).toBe(true);
    expect(employees.includes('open={drawer !== null')).toBe(true);
    expect(employees.includes("window.confirm(question)")).toBe(true);
    expect(employees.includes("variant=\"warning\"")).toBe(true);
  });

  it("لا مسارات أو مكوّنات مبيعات قديمة بعد التوحيد", () => {
    const app = read("App.tsx");
    const dashboard = read("pages/SalesDashboard.tsx");
    expect(app.includes("sales-new")).toBe(false);
    expect(app.includes("sales-returns")).toBe(false);
    expect(app.includes("navigate-sales-form")).toBe(false);
    expect(app.includes("navigate-sale-return")).toBe(false);
    expect(dashboard.includes("cashier:navigate-")).toBe(false);
    expect(dashboard.includes("function SaleDetails")).toBe(false);
    expect(dashboard.includes("SaleDetailDialog")).toBe(true);
  });

  it("لا إعادة تحميل كاملة للصفحة عند تعذّر قراءة التبويبات", () => {
    const app = read("App.tsx");
    const supplier = read("pages/SupplierDetails.tsx");
    expect(app.includes("window.location.reload")).toBe(false);
    expect(supplier.includes("window.location.reload")).toBe(false);
    expect(supplier.includes("setTabRevision")).toBe(true);
  });
});
