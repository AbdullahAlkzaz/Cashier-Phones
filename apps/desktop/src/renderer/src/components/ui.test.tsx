// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { formatCompactAmount, formatCompactNumber, formatMoney } from "@cashier/shared";
import { formatCount, Money, StatCard } from "./ui";

describe("Money", () => {
  it("غير مختصر = نفس الشكل القديم بدون title", () => {
    const { container } = render(<Money value={123456} />);
    expect(screen.getByText("1,234.56")).toBeTruthy();
    expect(container.textContent).toContain("ج.م");
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute("title")).toBeNull();
    // number stays inside bdi ltr
    const bdi = container.querySelector("bdi");
    expect(bdi?.getAttribute("dir")).toBe("ltr");
    expect(bdi?.textContent).toBe("1,234.56");
  });

  it("compact تحت المليون = نفس العرض بدون title", () => {
    const { container } = render(<Money value={123456} compact />);
    const root = container.firstElementChild as HTMLElement;
    const bdi = container.querySelector("bdi");
    expect(bdi?.textContent).toBe("1,234.56");
    expect(bdi?.textContent).toBe(formatCompactAmount(123456));
    expect(root.getAttribute("title")).toBeNull();
  });

  it("compact فوق المليون = اختصار + title بالرقم الكامل (formatMoney + ج.م)", () => {
    const value = 169_800_000; // 1,698,000.00 EGP
    const { container } = render(<Money value={value} compact />);
    const root = container.firstElementChild as HTMLElement;
    const bdi = container.querySelector("bdi");
    expect(bdi?.textContent).toBe(formatCompactAmount(value));
    expect(bdi?.textContent).not.toBe(formatMoney(value));
    expect(root.getAttribute("title")).toBe(`${formatMoney(value)} ج.م`);
  });
});

describe("StatCard", () => {
  it("قيمة نصية بشرطة (تاريخ) تفضل بنمط الرقم الكبير", () => {
    const { container } = render(<StatCard label="آخر تحديث" value="2026-12-18" />);
    const p = Array.from(container.querySelectorAll("p")).find((el) => el.textContent?.includes("2026-12-18"));
    expect(p).toBeTruthy();
    expect(p?.className).toContain("text-2xl");
    expect(p?.className).toContain("font-bold");
    expect(p?.className).not.toContain("text-sm font-normal text-slate-500");
  });

  it("قيمة نصية غير رقمية تفضل بالنمط الصغير الرمادي", () => {
    const { container } = render(<StatCard label="ملاحظة" value="نص عادي" />);
    const p = Array.from(container.querySelectorAll("p")).find((el) => el.textContent?.includes("نص عادي"));
    expect(p).toBeTruthy();
    expect(p?.className).toContain("text-sm");
    expect(p?.className).toContain("text-slate-500");
    expect(p?.className).not.toContain("text-2xl");
  });

  it("قيمة رقمية مع compact فوق المليون تتختصر مع title بالرقم الكامل", () => {
    const value = 2_500_000;
    const { container } = render(<StatCard label="العدد" value={value} compact />);
    const p = Array.from(container.querySelectorAll("p")).find((el) => el.textContent?.includes(formatCompactNumber(value)));
    expect(p).toBeTruthy();
    expect(p?.getAttribute("title")).toBe(formatCount(value));
    expect(p?.className).toContain("text-2xl");
  });

  it("غير مختصرة تفضل overflow-hidden whitespace-nowrap", () => {
    const { container } = render(<StatCard label="العدد" value={12345} />);
    const p = Array.from(container.querySelectorAll("p")).find((el) => el.textContent?.includes("12,345"));
    expect(p).toBeTruthy();
    expect(p?.className).toContain("overflow-hidden");
    expect(p?.className).toContain("whitespace-nowrap");
    // non-compact: no compact title (title is undefined)
    expect(p?.getAttribute("title")).toBeNull();
  });
});
