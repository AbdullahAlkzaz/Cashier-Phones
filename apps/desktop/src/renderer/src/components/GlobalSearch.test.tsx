// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { GlobalSearch, INLINE_SEARCH_ID, SEARCH_PICK_EVENT } from "./GlobalSearch";

vi.mock("../lib/api", () => ({
  api: vi.fn(async () => ({ groups: {} })),
}));

afterEach(() => {
  cleanup();
});

describe("GlobalSearch with the dashboard field", () => {
  it("sends Ctrl+K to the dashboard field when it is on screen", () => {
    render(
      <>
        <input id={INLINE_SEARCH_ID} aria-label="inline" />
        <GlobalSearch onOpen={vi.fn()} />
      </>,
    );
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(screen.getByLabelText("inline"));
  });

  it("opens a result picked in the dashboard field with the app's handler", () => {
    const onOpen = vi.fn();
    render(<GlobalSearch onOpen={onOpen} />);
    const hit = { type: "customer", id: 5, title: "عميل", route: "customers" };
    window.dispatchEvent(new CustomEvent(SEARCH_PICK_EVENT, { detail: hit }));
    expect(onOpen).toHaveBeenCalledWith(hit);
  });
});
