// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CashCounter } from "./CashCounter";

describe("CashCounter", () => {
  it("converts Arabic-Indic digits and reports piasters plus denominations", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<CashCounter onChange={onChange} />);

    await user.type(screen.getByLabelText("200 ج.م"), "٢");
    await user.type(screen.getByLabelText("50 ج.م"), "1");
    await user.type(screen.getByLabelText("فكة وعملات (ج.م)"), "1.50");

    expect(onChange).toHaveBeenLastCalledWith({
      total: 45150,
      denominations: {
        "200": 2,
        "100": 0,
        "50": 1,
        "20": 0,
        "10": 0,
        "5": 0,
        "1": 0,
        loose: 150,
      },
    });
    expect(screen.getByText(/451.50/)).toBeTruthy();
  });
});
