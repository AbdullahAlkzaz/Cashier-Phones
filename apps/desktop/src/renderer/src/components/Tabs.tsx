import { useRef, type KeyboardEvent } from "react";
import type { LucideIcon } from "lucide-react";

export type TabItem = { key: string; label: string; icon: LucideIcon };

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: TabItem[];
  active: string;
  onChange: (key: string) => void;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const direction = event.key === "ArrowLeft" ? 1 : -1;
    const next = (index + direction + tabs.length) % tabs.length;
    refs.current[next]?.focus();
    onChange(tabs[next]!.key);
  }
  return (
    <div
      role="tablist"
      aria-label="تبويبات الصفحة"
      className="flex items-end gap-7 border-b border-slate-200"
    >
      {tabs.map((tab, index) => {
        const Icon = tab.icon;
        const selected = tab.key === active;
        return (
          <button
            key={tab.key}
            ref={(element) => {
              refs.current[index] = element;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.key)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={`-mb-px inline-flex items-center gap-2 border-b-[3px] px-0.5 pb-3.5 pt-2 text-[15px] outline-none transition focus-visible:ring-2 focus-visible:ring-brand/40 ${selected ? "border-brand font-bold text-brand" : "border-transparent font-medium text-slate-500 hover:text-slate-700"}`}
          >
            <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
