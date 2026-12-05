// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { InlineSearch } from "./InlineSearch";
import { INLINE_SEARCH_ID } from "./GlobalSearch";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

const response = {
  groups: {
    customer: [
      { type: "customer", id: 1, title: "عميل أول", route: "customers" },
      { type: "customer", id: 2, title: "عميل ثان", route: "customers" },
    ],
  },
};

async function typeQuery(text: string) {
  const input = screen.getByRole("combobox");
  fireEvent.change(input, { target: { value: text } });
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
  await waitFor(() => expect(screen.queryByText("جارٍ البحث...")).toBeNull());
  return input;
}

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockResolvedValue(response);
});

afterEach(() => {
  cleanup();
});

describe("InlineSearch", () => {
  it("is a plain field with the shared id and no list until used", () => {
    render(<InlineSearch onPick={vi.fn()} />);
    const input = screen.getByRole("combobox");
    expect(input.id).toBe(INLINE_SEARCH_ID);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("shows suggestions in a list under the field", async () => {
    render(<InlineSearch onPick={vi.fn()} />);
    await typeQuery("عميل");
    expect(apiMock).toHaveBeenCalledWith(expect.stringContaining(encodeURIComponent("عميل")));
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  it("moves with the arrow keys and picks the chosen result with Enter", async () => {
    const onPick = vi.fn();
    render(<InlineSearch onPick={onPick} />);
    const input = await typeQuery("عميل");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 2, type: "customer" }));
    expect(screen.queryByRole("listbox")).toBeNull();
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("closes with Escape", async () => {
    render(<InlineSearch onPick={vi.fn()} />);
    const input = await typeQuery("عميل");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("closes when clicking outside", async () => {
    render(<InlineSearch onPick={vi.fn()} />);
    await typeQuery("عميل");
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("says when nothing matches", async () => {
    apiMock.mockResolvedValue({ groups: {} });
    render(<InlineSearch onPick={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "xyz" } });
    expect(await screen.findByText("لا توجد نتائج")).toBeTruthy();
  });
});
