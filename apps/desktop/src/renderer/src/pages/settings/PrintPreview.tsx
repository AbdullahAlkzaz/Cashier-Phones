import { useEffect, useRef, useState } from "react";
import { apiBlobPost } from "../../lib/api";
import { Card } from "../../components/ui";

type Kind = "receipt" | "sticker";

/**
 * Live print preview (no printing, no bytes to printer).
 * POST current form values (only known keys) to /print/preview/:kind; debounce 500ms;
 * abort stale requests; revoke blob URLs. Loading / empty / error states (Arabic).
 */
export function PrintPreview({
  kind,
  title,
  values,
  keys,
  widthPx,
  rev,
}: {
  kind: Kind;
  title: string;
  values: Record<string, string>;
  keys: readonly string[];
  /** 1:1 display width in px for receipt (e.g. receipt_paper_dots). */
  widthPx?: number;
  /** External change token (e.g. logo revision) to force refetch. */
  rev?: number | string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const currentUrl = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Serialize only relevant keys; re-fetch on change.
  const body = JSON.stringify(
    Object.fromEntries(keys.filter((k) => values[k] !== undefined).map((k) => [k, values[k] ?? ""])),
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError("");
      apiBlobPost(`/print/preview/${kind}`, JSON.parse(body), controller.signal)
        .then((blob) => {
          if (controller.signal.aborted) return;
          const next = URL.createObjectURL(blob);
          if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
          currentUrl.current = next;
          setUrl(next);
          setLoading(false);
        })
        .catch((e: unknown) => {
          if (controller.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
          const message = e instanceof Error && "messageAr" in e ? String((e as { messageAr?: string }).messageAr ?? "") : "";
          setError(message || "تعذر إنشاء المعاينة");
          setLoading(false);
          // keep last good image if any
        });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [body, kind, rev]);

  // Revoke on unmount.
  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
      currentUrl.current = null;
    },
    [],
  );

  return (
    <Card className="min-w-0">
      <h3 className="text-sm font-bold mb-3">{title}</h3>
      <div
        className="rounded-xl border border-slate-200 bg-white overflow-auto"
        style={{ maxHeight: 560 }}
        aria-live="polite"
      >
        {error ? (
          <div className="p-4 text-sm text-red-700">{error}</div>
        ) : url ? (
          <img
            src={url}
            alt={title}
            className="block bg-white"
            style={{ width: widthPx ? `${widthPx}px` : undefined, maxWidth: "none", height: "auto" }}
          />
        ) : (
          <div className="p-4 text-sm text-slate-400">{loading ? "جاري إنشاء المعاينة…" : "لا توجد معاينة"}</div>
        )}
      </div>
      {loading && url && <p className="mt-2 text-xs text-slate-400">جاري التحديث…</p>}
    </Card>
  );
}
