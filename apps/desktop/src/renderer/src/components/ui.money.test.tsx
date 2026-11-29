// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Money, formatAmount } from "./ui";

describe("one money renderer", () => {
  it("keeps the minus sign inside bdi and the currency after it", () => {
    render(<Money value={-1250} />);
    const number = screen.getByText("-12.50");
    expect(number.tagName).toBe("BDI");
    expect(number.getAttribute("dir")).toBe("ltr");
    expect(number.parentElement?.textContent).toBe("-12.50\u00a0ج.م");
    expect(number.nextSibling?.textContent).toBe("\u00a0ج.م");
  });

  it("drops .00 only for whole amounts and uses the same text helper", () => {
    expect(formatAmount(360900)).toBe("3,609\u00a0ج.م");
    expect(formatAmount(12050)).toBe("120.50\u00a0ج.م");
    render(<Money value={360900} />);
    expect(screen.getByText("3,609").parentElement?.textContent).toBe(
      "3,609\u00a0ج.م",
    );
  });
});
