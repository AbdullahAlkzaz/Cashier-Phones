import { useEffect, useRef, useState } from "react";
import { Maximize2, Printer, Ruler, Scan } from "lucide-react";
import { apiBlobPost } from "../../lib/api";
import { Button } from "../../components/ui";
import { SectionCard } from "../../components/SectionCard";

type Kind = "receipt" | "sticker";
type Fit = "fit" | "actual";

const STICKER_PAD = 12;

export function PrintPreview({
  kind,
  title,
  values,
  keys,
  rev,
  className = "",
}: {
  kind: Kind;
  title: string;
  values: Record<string, string>;
  keys: readonly string[];
  rev?: number | string;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [fit, setFit] = useState<Fit>("fit");
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const boxRef = useRef<HTMLDivElement | null>(null);
  const currentUrl = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const body = JSON.stringify(
    Object.fromEntries(keys.filter((k) => values[k] !== undefined).map((k) => [k, values[k] ?? ""])),
  );

  // fetch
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
        });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [body, kind, rev]);

  // measure preview box
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r) setBox({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [url, kind]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
      currentUrl.current = null;
    },
    [],
  );

  const isReceipt = kind === "receipt";
  const receiptWidthPx = receiptWidth(values);
  const wMm = num(values.label_width_mm, 35);
  const hMm = num(values.label_height_mm, 25);
  const offsetX = intNum(values.label_offset_x, 0);
  const offsetY = intNum(values.label_offset_y, 0);

  // sticker scale (JS, no CSS transform)
  const labelW = natural?.w ?? mmDots(wMm);
  const labelH = natural?.h ?? mmDots(hMm);
  const availW = Math.max(1, box.w - STICKER_PAD * 2);
  const availH = Math.max(1, box.h - STICKER_PAD * 2);
  const scale = Math.max(1, Math.floor(Math.min(availW / labelW, availH / labelH || 1)));
  const scale1TooWide = labelW * 1 > availW;
  const stickerW = scale1TooWide ? availW : labelW * scale;
  const pixelated = !scale1TooWide;

  if (isReceipt) {
    return (
      <SectionCard
        icon={Printer}
        title={title}
        className={`flex flex-1 min-h-0 flex-col ${className}`}
      >
        <div className="flex items-center justify-end gap-2 -mt-1 mb-1">
          <Button variant="ghost" className="h-8 px-2 text-xs" onClick={() => setFit((f) => (f === "fit" ? "actual" : "fit"))}>
            {fit === "fit" ? <Scan className="h-3.5 w-3.5 ml-1 inline-block" aria-hidden="true" /> : <Maximize2 className="h-3.5 w-3.5 ml-1 inline-block" aria-hidden="true" />}
            حجم حقيقي / ملاءمة العرض
          </Button>
        </div>
        <div
          ref={boxRef}
          className="flex-1 min-h-0 overflow-auto rounded-xl border border-slate-200 bg-white shadow-sm max-h-[60vh] lg:max-h-none"
          aria-live="polite"
        >
          {error ? (
            <div className="p-4 text-sm text-red-700">{error}</div>
          ) : url ? (
            <img
              src={url}
              alt={title}
              className="block bg-white"
              style={
                fit === "fit"
                  ? { width: "100%", height: "auto", maxWidth: "100%" }
                  : { width: `${receiptWidthPx}px`, height: "auto", maxWidth: "none" }
              }
            />
          ) : (
            <div className="p-4 text-sm text-slate-400">{loading ? "جاري إنشاء المعاينة…" : "لا توجد معاينة"}</div>
          )}
        </div>
        {loading && url && <p className="mt-1 text-xs text-slate-400">جاري التحديث…</p>}
      </SectionCard>
    );
  }

  // sticker
  return (
    <SectionCard icon={Ruler} title={title} className={`flex-none ${className}`}>
      <div
        ref={boxRef}
        className="flex items-center justify-center overflow-auto rounded-xl border border-slate-200 bg-slate-50"
        style={{ minHeight: 140, height: 200 }}
        aria-live="polite"
      >
        {error ? (
          <div className="p-4 text-sm text-red-700">{error}</div>
        ) : url ? (
          <div
            className="relative bg-white shadow ring-1 ring-slate-200"
            style={{
              width: (pixelated ? labelW * scale : availW) + STICKER_PAD * 2,
              height: (pixelated ? labelH * scale : (labelH * availW) / labelW) + STICKER_PAD * 2,
              margin: "auto",
              flexShrink: 0,
            }}
          >
            <img
              src={url}
              alt={title}
              onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              className="absolute bg-white"
              style={{
                left: STICKER_PAD + offsetX * (pixelated ? scale : 1),
                top: STICKER_PAD + offsetY * (pixelated ? scale : 1),
                width: pixelated ? labelW * scale : "100%",
                height: pixelated ? labelH * scale : "auto",
                maxWidth: "none",
                imageRendering: pixelated ? "pixelated" : "auto",
                margin: "auto",
              }}
            />
          </div>
        ) : (
          <div className="p-4 text-sm text-slate-400">{loading ? "جاري إنشاء المعاينة…" : "لا توجد معاينة"}</div>
        )}
      </div>
      <p className="text-center text-xs text-slate-500" dir="ltr">{trimNum(wMm)} × {trimNum(hMm)} مم</p>
      {loading && url && <p className="text-xs text-slate-400 text-center">جاري التحديث…</p>}
    </SectionCard>
  );
}

function receiptWidth(values: Record<string, string>): number {
  const n = Number(values.receipt_paper_dots);
  return Number.isInteger(n) && n >= 256 && n <= 832 ? n : 576;
}
function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
function intNum(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) ? n : fallback;
}
function trimNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
function mmDots(mm: number): number {
  return Math.max(8, Math.round((mm * 203) / 25.4 / 8) * 8);
}
