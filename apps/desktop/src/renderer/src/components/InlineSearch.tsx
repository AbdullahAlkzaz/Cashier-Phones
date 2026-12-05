import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Search } from "lucide-react";
import { api } from "../lib/api";
import { formatAmount } from "./ui";
import {
  GROUPS,
  INLINE_SEARCH_ID,
  SEARCH_PICK_EVENT,
  highlight,
  type SearchHit,
} from "./GlobalSearch";

type SearchResponse = { groups: Record<string, SearchHit[]> };

const LIST_ID = "dashboard-search-list";
const GROUP_ORDER = GROUPS.map((group) => group.type);

function pickViaEvent(hit: SearchHit) {
  window.dispatchEvent(new CustomEvent(SEARCH_PICK_EVENT, { detail: hit }));
}

/**
 * Search field for the dashboard. Suggestions open in a list right under the field.
 * A picked result is sent to GlobalSearch (through an event) so the app opens that item.
 */
export function InlineSearch({
  onPick = pickViaEvent,
  panelClass = "inset-x-0",
}: {
  onPick?: (hit: SearchHit) => void;
  /** Position and width of the suggestion list, relative to the field. */
  panelClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<Record<string, SearchHit[]>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);

  useEffect(() => {
    if (!open) return;
    function onMouseDown(event: MouseEvent) {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      setGroups({});
      setLoading(false);
      setError("");
      return;
    }
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    const timer = window.setTimeout(() => {
      void api<SearchResponse>(`/search?q=${encodeURIComponent(q)}&limit=5`)
        .then((response) => {
          if (id !== requestId.current) return;
          setGroups(response.groups ?? {});
          setActiveIndex(0);
        })
        .catch((err) => {
          if (id !== requestId.current) return;
          setError(err instanceof Error ? err.message : "تعذر البحث");
          setGroups({});
        })
        .finally(() => {
          if (id === requestId.current) setLoading(false);
        });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  const flat = useMemo(
    () => GROUP_ORDER.flatMap((type) => (groups[type] ?? []).slice(0, 5)),
    [groups],
  );

  useEffect(() => {
    if (activeIndex >= flat.length) setActiveIndex(Math.max(0, flat.length - 1));
  }, [flat, activeIndex]);

  function openResult(hit: SearchHit) {
    setOpen(false);
    setQuery("");
    setGroups({});
    inputRef.current?.blur();
    onPick(hit);
  }

  function onInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      inputRef.current?.blur();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((index) => Math.max(0, Math.min(flat.length - 1, index + 1)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (loading) return;
      const hit = flat[activeIndex];
      if (hit) openResult(hit);
    }
  }

  const trimmed = query.trim();

  return (
    <div ref={boxRef} className="relative">
      <div className="relative">
        <Search
          className="pointer-events-none absolute right-4 top-1/2 h-6 w-6 -translate-y-1/2 text-slate-400"
          aria-hidden="true"
        />
        <input
          id={INLINE_SEARCH_ID}
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="بحث عام"
          aria-expanded={open}
          aria-controls={LIST_ID}
          autoComplete="off"
          value={query}
          placeholder="ابحث عن فاتورة أو عميل…"
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onKeyDown={onInputKeyDown}
          className="h-14 w-full rounded-full border border-slate-300 bg-white pl-6 pr-14 text-base text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand/20"
        />
      </div>
      {open && (
        <div
          id={LIST_ID}
          role="listbox"
          aria-label="نتائج البحث"
          className={`absolute ${panelClass} top-full z-50 mt-2 overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-xl`}
        >
          <div className="max-h-[60vh] overflow-y-auto p-2">
            {!trimmed && (
              <p className="p-3 text-sm text-slate-500">
                ابحث برقم الفاتورة أو التذكرة، اسم العميل أو المورد، المنتج، IMEI
              </p>
            )}
            {loading && <p className="p-3 text-sm text-slate-500">جارٍ البحث...</p>}
            {error && <p className="p-3 text-sm text-red-600">{error}</p>}
            {!loading && !error && trimmed && flat.length === 0 && (
              <p className="p-3 text-sm text-slate-500">لا توجد نتائج</p>
            )}
            {GROUPS.map(({ type, label, icon: Icon }) => {
              const items = (groups[type] ?? []).slice(0, 5);
              if (items.length === 0) return null;
              return (
                <section key={type} className="mb-2">
                  <h3 className="px-2 py-1 text-xs font-bold text-slate-500">{label}</h3>
                  <div>
                    {items.map((item) => {
                      const index = flat.indexOf(item);
                      return (
                        <button
                          key={`${type}-${item.id}`}
                          type="button"
                          role="option"
                          aria-selected={index === activeIndex}
                          onClick={() => openResult(item)}
                          onMouseEnter={() => setActiveIndex(index)}
                          className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-start ${
                            index === activeIndex ? "bg-brand/10" : "hover:bg-slate-100"
                          }`}
                        >
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500">
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-slate-900">
                              {highlight(item.title, query)}
                            </span>
                            {item.subtitle && (
                              <span className="block truncate text-sm text-slate-500">
                                {highlight(item.subtitle, query)}
                              </span>
                            )}
                          </span>
                          {item.meta && (
                            <span className="shrink-0 text-end text-xs text-slate-500">
                              {item.meta.amount !== undefined && (
                                <span className="block text-sm font-semibold text-slate-800">
                                  {formatAmount(item.meta.amount)}
                                </span>
                              )}
                              {item.meta.date && (
                                <bdi dir="ltr" className="block">
                                  {item.meta.date.slice(0, 10)}
                                </bdi>
                              )}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
          <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-400">
            ↑ ↓ للتنقل · Enter للفتح · Esc للإغلاق
          </p>
        </div>
      )}
    </div>
  );
}
