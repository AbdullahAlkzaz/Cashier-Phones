// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginScreen } from "./components/auth/LoginScreen";
import { Shell } from "./components/Shell";

vi.mock("./lib/api", () => ({ api: vi.fn(async () => ({ total: 0 })) }));

const read = (relative: string) =>
  readFileSync(resolve(process.cwd(), "src/renderer/src", relative), "utf8");

beforeEach(() => {
  // jsdom has no layout/scroll implementation; Shell only calls scrollTo on page change.
  if (!HTMLElement.prototype.scrollTo)
    HTMLElement.prototype.scrollTo = vi.fn() as typeof HTMLElement.prototype.scrollTo;
});
afterEach(() => cleanup());

describe("سلسلة ارتفاع الشاشة", () => {
  it("html و body و #root ياخدوا ارتفاع الشاشة كله", () => {
    expect(read("index.css")).toContain("html, body, #root { height: 100%; }");
  });

  it("الكلاسات الأساسية موجودة في المصدر", () => {
    const shell = read("components/Shell.tsx");
    expect(shell).toContain('<div className="h-full flex">');
    expect(shell).toContain('className="sticky top-0 h-screen w-64 shrink-0');
    expect(shell).toContain('className="flex-1 overflow-y-auto p-8"');
    for (const file of [
      "components/auth/LoginScreen.tsx",
      "components/auth/PairingScreen.tsx",
      "pages/SetupPage.tsx",
    ])
      expect(read(file), `${file} must center its card`).toContain(
        "place-items-center",
      );
    expect(read("components/auth/LoginScreen.tsx")).toContain(
      'className="grid h-full place-items-center',
    );
  });

  it("كارت الدخول متوسط رأسيًا وأفقيًا في DOM", () => {
    const { container } = render(<LoginScreen onLogin={async () => {}} />);
    const card = container.firstElementChild as HTMLElement;
    for (const cls of ["grid", "h-full", "place-items-center"])
      expect(card.className.split(/\s+/), `missing ${cls}`).toContain(cls);
  });

  it("السايد بار يبقى بطول الشاشة حتى لو المحتوى قصير", () => {
    const { container } = render(
      <Shell page="dashboard" onNavigate={vi.fn()} shopName="متجر" user={null}>
        <p>محتوى قصير</p>
      </Shell>,
    );
    const root = container.firstElementChild as HTMLElement;
    const aside = root.querySelector("aside") as HTMLElement;
    const main = root.querySelector("main") as HTMLElement;
    for (const cls of ["h-full", "flex"])
      expect(root.className.split(/\s+/), `missing ${cls}`).toContain(cls);
    for (const cls of ["sticky", "top-0", "h-screen", "shrink-0", "flex-col"])
      expect(aside.className.split(/\s+/), `missing ${cls}`).toContain(cls);
    for (const cls of ["flex-1", "overflow-y-auto"])
      expect(main.className.split(/\s+/), `missing ${cls}`).toContain(cls);
    // Short content: the scroll container is main, not the page, so the aside keeps full height.
    expect(main.textContent).toContain("محتوى قصير");
    expect(aside.querySelectorAll("nav button").length).toBeGreaterThan(0);
  });
});
