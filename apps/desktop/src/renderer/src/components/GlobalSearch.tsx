import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { Search } from "lucide-react";
import { Modal } from "./ui";

type SearchHit = {
  type: string;
  id: number;
  title: string;
  subtitle?: string;
  route: string;
};

type SearchResponse = {
  groups: Record<string, SearchHit[]>;
};

const GROUP_ORDER = ["product", "phone", "customer", "supplier", "sale", "repair"];
const GROUP_LABELS: Record<string, string> = {
  product: "منتجات",
  phone: "هواتف",
  customer: "عملاء",
  supplier: "موردون",
  sale: "فواتير بيع",
  repair: "تذاكر صيانة",
};

function highlight(text: string, query: string) {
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

export function GlobalSearch({ onNavigate }: { onNavigate: (page: string) => void }) {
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
        setOpen(true);
        return;
      }
      if (!open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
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
    onNavigate(result.route);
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
        const result = flat[activeIndex];
        if (result) openResult(result);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, flat, activeIndex]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-4 left-4 z-40 rounded-full border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg"
        aria-label="بحث عام"
      >
        <Search className="inline h-4 w-4" /> بحث (Ctrl+K)
      </button>
      <Modal open={open} title="بحث عام" onClose={() => setOpen(false)} size="lg">
        <div className="space-y-3">
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="بحث في المنتجات، الهواتف، العملاء، الموردين، الفواتير، التذاكر..."
            className="w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand"
          />
          <div className="max-h-[60vh] overflow-y-auto">
            {loading && <p className="p-3 text-sm text-slate-500">جارٍ البحث...</p>}
            {error && <p className="p-3 text-sm text-red-600">{error}</p>}
            {!loading && !error && query.trim() && flat.length === 0 && (
              <p className="p-3 text-sm text-slate-500">لا توجد نتائج</p>
            )}
            {GROUP_ORDER.map((type) => {
              const items = (groups[type] ?? []).slice(0, 5);
              if (items.length === 0) return null;
              return (
                <section key={type} className="mb-3">
                  <h3 className="px-2 py-1 text-xs font-bold text-slate-500">
                    {GROUP_LABELS[type]}
                  </h3>
                  <ul>
                    {items.map((item) => {
                      const index = flat.indexOf(item);
                      return (
                        <li key={`${type}-${item.id}`}>
                          <button
                            type="button"
                            onClick={() => openResult(item)}
                            className={`flex w-full items-start gap-3 rounded-xl px-3 py-2 text-start ${
                              index === activeIndex ? "bg-brand/10" : "hover:bg-slate-100"
                            }`}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block font-medium text-slate-900">
                                {highlight(item.title, query)}
                              </span>
                              {item.subtitle && (
                                <span className="block text-sm text-slate-500">
                                  {highlight(item.subtitle, query)}
                                </span>
                              )}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>
      </Modal>
    </>
  );
}
