// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CashCounter } from "./CashCounter";

describe("CashCounter", () => {
  it("converts Arabic-Indic digits and reports piasters plus v2 denominations", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<CashCounter onChange={onChange} />);

    await user.type(screen.getByLabelText("200 ج.م — باكو"), "0");
    await user.type(screen.getByLabelText("200 ج.م — فراكشن"), "٢");
    await user.type(screen.getByLabelText("50 ج.م — باكو"), "0");
    await user.type(screen.getByLabelText("50 ج.م — فراكشن"), "1");
    await user.type(screen.getByLabelText("0.50 ج.م — باكو"), "0");
    await user.type(screen.getByLabelText("0.50 ج.م — فراكشن"), "3");

    expect(onChange).toHaveBeenLastCalledWith({
      total: 45150,
      denominations: {
        v: 2,
        counts: {
          "20000": { packs: 0, loose: 2 },
          "10000": { packs: 0, loose: 0 },
          "5000": { packs: 0, loose: 1 },
          "2000": { packs: 0, loose: 0 },
          "1000": { packs: 0, loose: 0 },
          "500": { packs: 0, loose: 0 },
          "100": { packs: 0, loose: 0 },
          "50": { packs: 0, loose: 3 },
          "25": { packs: 0, loose: 0 },
        },
      },
      invalid: false,
    });
    expect(screen.getByText(/451.50/)).toBeTruthy();
  });
});
