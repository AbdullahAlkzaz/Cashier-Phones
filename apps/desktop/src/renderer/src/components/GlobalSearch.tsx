import { useEffect, useMemo, useRef, useState } from "react";
import {
  Package,
  Receipt,
  Search,
  ShoppingCart,
  Smartphone,
  Truck,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { api } from "../lib/api";
import { OPEN_SEARCH_EVENT } from "../lib/searchTargets";
import { Modal, formatAmount } from "./ui";

export type SearchHit = {
  type: string;
  id: number;
  title: string;
  subtitle?: string;
  route: string;
  meta?: { amount?: number; date?: string };
};

type SearchResponse = {
  groups: Record<string, SearchHit[]>;
};

export const GROUPS: Array<{ type: string; label: string; icon: LucideIcon }> = [
  { type: "sale", label: "فواتير بيع", icon: Receipt },
  { type: "purchase", label: "فواتير شراء", icon: ShoppingCart },
  { type: "repair", label: "تذاكر صيانة", icon: Wrench },
  { type: "customer", label: "عملاء", icon: Users },
  { type: "supplier", label: "موردون", icon: Truck },
  { type: "product", label: "منتجات", icon: Package },
  { type: "phone", label: "هواتف", icon: Smartphone },
];
const GROUP_ORDER = GROUPS.map((group) => group.type);

/** The dashboard search field has this id. While it is on screen it takes Ctrl+K and the sidebar button. */
export const INLINE_SEARCH_ID = "dashboard-search-input";
/** Fired with a SearchHit as `detail` when a result is picked in the dashboard field. */
export const SEARCH_PICK_EVENT = "cashier:search-pick";

function focusInlineSearch(): boolean {
  const el = document.getElementById(INLINE_SEARCH_ID);
  if (!(el instanceof HTMLInputElement)) return false;
  el.focus();
  el.select();
  return true;
}

export function highlight(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const index = text.toLowerCase().indexOf(q.toLowerCase());
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark className="rounded bg-amber-200 px-0.5 text-inherit">
        {text.slice(index, index + q.length)}
      </mark>
      {text.slice(index + q.length)}
    </>
  );
}

/**
 * Global search dialog. It is opened with Ctrl/Cmd+K or by the search field in the sidebar
 * (which dispatches OPEN_SEARCH_EVENT), so nothing floats over the page. Choosing a result
 * calls onOpen with the item's type and id so the app can open that exact item.
 */
export function GlobalSearch({
  onOpen,
  onNavigate,
}: {
  onOpen?: (hit: SearchHit) => void;
  onNavigate?: (page: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<Record<string, SearchHit[]>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!focusInlineSearch()) setOpen(true);
        return;
      }
      if (!open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    }
    function onOpenEvent() {
      if (!focusInlineSearch()) setOpen(true);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_SEARCH_EVENT, onOpenEvent);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_SEARCH_EVENT, onOpenEvent);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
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

  const pickRef = useRef({ onOpen, onNavigate });
  pickRef.current = { onOpen, onNavigate };
  useEffect(() => {
    function onPick(event: Event) {
      const hit = (event as CustomEvent<SearchHit>).detail;
      if (!hit) return;
      const { onOpen: openHit, onNavigate: navigate } = pickRef.current;
      if (openHit) openHit(hit);
      else navigate?.(hit.route);
    }
    window.addEventListener(SEARCH_PICK_EVENT, onPick);
    return () => window.removeEventListener(SEARCH_PICK_EVENT, onPick);
  }, []);

  const flat = useMemo(
    () => GROUP_ORDER.flatMap((type) => (groups[type] ?? []).slice(0, 5)),
    [groups],
  );

  useEffect(() => {
    if (activeIndex >= flat.length) setActiveIndex(Math.max(0, flat.length - 1));
  }, [flat, activeIndex]);

  function openResult(result: SearchHit) {
    setOpen(false);
    setQuery("");
    setGroups({});
    if (onOpen) onOpen(result);
    else onNavigate?.(result.route);
  }

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((index) => Math.min(flat.length - 1, index + 1));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((index) => Math.max(0, index - 1));
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (loading) return;
        const result = flat[activeIndex];
        if (result) openResult(result);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, flat, activeIndex, loading]);

  return (
    <Modal open={open} title="بحث عام" onClose={() => setOpen(false)} size="lg">
      <div className="space-y-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="بحث عام"
            placeholder="ابحث برقم الفاتورة أو التذكرة، اسم العميل أو المورد، المنتج، IMEI..."
            className="w-full rounded-xl border border-slate-300 py-2.5 pl-3 pr-10 outline-none focus:border-brand"
          />
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          {loading && <p className="p-3 text-sm text-slate-500">جارٍ البحث...</p>}
          {error && <p className="p-3 text-sm text-red-600">{error}</p>}
          {!loading && !error && query.trim() && flat.length === 0 && (
            <p className="p-3 text-sm text-slate-500">لا توجد نتائج</p>
          )}
          {GROUPS.map(({ type, label, icon: Icon }) => {
            const items = (groups[type] ?? []).slice(0, 5);
            if (items.length === 0) return null;
            return (
              <section key={type} className="mb-3">
                <h3 className="px-2 py-1 text-xs font-bold text-slate-500">{label}</h3>
                <ul>
                  {items.map((item) => {
                    const index = flat.indexOf(item);
                    return (
                      <li key={`${type}-${item.id}`}>
                        <button
                          type="button"
                          onClick={() => openResult(item)}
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
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
        <p className="border-t border-slate-100 pt-2 text-xs text-slate-400">
          ↑ ↓ للتنقل · Enter للفتح · Esc للإغلاق
        </p>
      </div>
    </Modal>
  );
}
