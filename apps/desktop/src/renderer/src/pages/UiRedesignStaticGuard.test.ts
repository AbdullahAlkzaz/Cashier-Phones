import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(process.cwd(), "src/renderer/src");
const read = (relative: string) => readFileSync(resolve(root, relative), "utf8");

function sourceFiles(dir = root): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    if (!/\.(tsx|ts)$/.test(entry.name) || /\.test\./.test(entry.name)) return [];
    return entry.name === "ui.tsx" || entry.name === "LockScreen.tsx" ? [] : [full];
  });
}

describe("Static guard — UI redesign without data or date changes", () => {
  it("يوفّر ملف الواجهة المشتركة كل المكوّنات المطلوبة", () => {
    const ui = read("components/ui.tsx");
    for (const name of [
      "export function StatCard",
      "export function ChartCard",
      "export function LineAreaChart",
      "export function BarChart",
      "export function PeriodFilter",
      "export function Modal",
      "export function ActionMenu",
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

  it("يمنع عودة اللوحات الجانبية ويستخدم النافذة المشتركة في الموظفين", () => {
    const ui = read("components/ui.tsx");
    const employees = read("pages/employees/EmployeesPage.tsx");
    expect(ui.includes("export function Drawer")).toBe(false);
    expect(ui.includes("side panel")).toBe(false);
    expect(employees.includes("<Drawer")).toBe(false);
    expect(employees.includes("<Modal")).toBe(true);
    expect(employees.includes('open={form !== null')).toBe(true);
  });

  it("كل النوافذ والقوائم تمر عبر المكوّنين المشتركين", () => {
    const files = [
      "pages/SalesDashboard.tsx",
      "pages/PhonesPanel.tsx",
      "pages/SupplierSchedule.tsx",
      "pages/employees/EmployeesPage.tsx",
      "components/SaleDetailDialog.tsx",
      "pages/SupplierDetails.tsx",
      "pages/ProductProfile.tsx",
      "pages/RepairsPage.tsx",
      "pages/accounts/ExpensesTab.tsx",
      "pages/settings/SecurityTab.tsx",
    ];
    for (const file of files) {
      const source = read(file);
      expect(source.includes("<Drawer"), `${file} must not use Drawer`).toBe(false);
      expect(source.includes('role="dialog"'), `${file} must use Modal`).toBe(false);
      expect(source.includes("fixed inset-0"), `${file} must use Modal`).toBe(false);
    }
  });

  it("يمنع عودة أي لوحة جانبية أو نافذة مكتوبة يدويًا في كل الشاشات", () => {
    for (const file of sourceFiles()) {
      const source = readFileSync(file, "utf8");
      expect(source.includes("<Drawer"), `${file} must not use Drawer`).toBe(false);
      expect(source.includes("side panel"), `${file} must not use a side panel`).toBe(false);
      expect(source.includes("SidePanel"), `${file} must not use a side panel`).toBe(false);
      expect(source.includes('role="dialog"'), `${file} must use Modal`).toBe(false);
      expect(source.includes("fixed inset-0"), `${file} must use Modal`).toBe(false);
      expect(source.includes('role="menu"'), `${file} must use ActionMenu`).toBe(false);
      expect(source.includes('role="menuitem"'), `${file} must use ActionMenu`).toBe(false);
      expect(source.includes("MoreHorizontal"), `${file} must use ActionMenu`).toBe(false);
    }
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
