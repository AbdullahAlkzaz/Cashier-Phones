// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { Banknote } from "lucide-react";
import { StatCard } from "./ui";

afterEach(cleanup);

const card = (container: HTMLElement) => container.firstElementChild as HTMLElement;
const valueEl = (name: string) => screen.getByText(name).closest("p") as HTMLElement;

describe("StatCard surface and number color", () => {
  it("keeps a neutral card surface and colors only the number for every tone", () => {
    const { container } = render(
      <>
        <StatCard label="مبيعات اليوم" value={12000} icon={Banknote} tone="blue" />
        <StatCard label="مرتجع" value={500} icon={Banknote} tone="amber" />
        <StatCard label="عجز" value={300} icon={Banknote} tone="red" />
        <StatCard label="ربح" value={700} icon={Banknote} tone="success" />
        <StatCard label="صفر" value={0} icon={Banknote} tone="neutral" />
      </>,
    );
    for (const el of Array.from(container.children) as HTMLElement[]) {
      expect(el.className).toContain("border-slate-200");
      expect(el.className).toContain("bg-white");
      expect(el.className).not.toMatch(/bg-blue-50|bg-amber-50|bg-red-50|bg-emerald-50/);
    }
  });

  it("maps each tone to its number color, with neutral gray at zero", () => {
    const { container } = render(
      <>
        <StatCard label="إجمالي" value={12000} icon={Banknote} tone="blue" />
        <StatCard label="مرتجع" value={500} icon={Banknote} tone="warning" />
        <StatCard label="عجز" value={300} icon={Banknote} tone="danger" />
        <StatCard label="ربح" value={700} icon={Banknote} tone="success" />
        <StatCard label="صفر" value={0} icon={Banknote} tone="neutral" />
      </>,
    );
    const [blue, , , , zero] = Array.from(container.children) as HTMLElement[];
    expect(valueEl("12,000").className).toContain("text-blue-600");
    expect(valueEl("500").className).toContain("text-amber-600");
    expect(valueEl("300").className).toContain("text-red-600");
    expect(valueEl("700").className).toContain("text-emerald-600");
    expect(valueEl("0").className).toContain("text-slate-600");
    expect(blue!.className).toContain("bg-white");
    expect(within(container).getByText("إجمالي").className).toContain("text-slate-500");
    expect(zero!.className).toContain("bg-white");
  });

  it("uses a 48x48 tinted icon block on the left, vertically centered with the text", () => {
    const { container } = render(<StatCard label="مبيعات" value={1} icon={Banknote} tone="blue" />);
    const row = card(container).firstElementChild as HTMLElement;
    expect(row.className).toContain("flex");
    expect(row.className).toContain("items-center");
    expect(row.className).toContain("gap-4");
    // RTL row: the text column comes first (screen right) and the icon last (screen left).
    const textColumn = row.firstElementChild as HTMLElement;
    const block = row.lastElementChild as HTMLElement;
    expect(textColumn.textContent).toContain("مبيعات");
    expect(textColumn.className).toContain("text-right");
    expect(block.className).toContain("h-12");
    expect(block.className).toContain("w-12");
    expect(block.className).toContain("bg-blue-50");
    const icon = block.querySelector("svg") as SVGElement;
    expect(icon.getAttribute("class")).toContain("h-[26px]");
    expect(icon.getAttribute("class")).toContain("text-blue-600");
  });
});
