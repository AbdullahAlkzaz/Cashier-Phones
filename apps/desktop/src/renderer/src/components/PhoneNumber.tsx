import { buildTelUrl, buildWhatsAppUrl, parsePhone } from "@cashier/shared";
import { Phone } from "lucide-react";

type Props = {
  value: string | null | undefined;
  className?: string;
  /** Show a small call (tel:) affordance alongside WhatsApp. Default true. */
  showCall?: boolean;
  /** "inline" for table cells, "block" for detail rows. */
  variant?: "inline" | "block";
  emptyText?: string;
};

function toWesternDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => {
    const code = d.codePointAt(0) ?? 0;
    if (code >= 0x0660 && code <= 0x0669) return String.fromCharCode(code - 0x0660 + 0x30);
    if (code >= 0x06f0 && code <= 0x06f9) return String.fromCharCode(code - 0x06f0 + 0x30);
    return d;
  });
}

function WhatsAppGlyph({ className = "h-4 w-4" }: { className?: string }) {
  // Simple WhatsApp-like glyph (chat bubble + phone) to avoid external brand assets.
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.5 0 .16 5.34.16 11.9c0 2.1.55 4.15 1.6 5.96L0 24l6.3-1.65a11.86 11.86 0 0 0 5.76 1.47h.01c6.56 0 11.9-5.34 11.9-11.9 0-3.18-1.24-6.17-3.45-8.44Zm-8.46 18.32h-.01a9.86 9.86 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.64-.24-.38a9.85 9.85 0 0 1-1.51-5.27c0-5.45 4.44-9.89 9.9-9.89 2.64 0 5.12 1.03 6.98 2.9a9.82 9.82 0 0 1 2.9 6.99c0 5.45-4.44 9.9-9.89 9.9Zm5.42-7.4c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.95 1.17-.17.2-.35.22-.65.07-.3-.15-1.25-.46-2.38-1.47-.88-.78-1.47-1.75-1.64-2.05-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.5h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.87 1.22 3.07.15.2 2.1 3.2 5.08 4.49.71.31 1.27.49 1.7.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z" />
    </svg>
  );
}

function openExternal(url: string) {
  // Electron main's setWindowOpenHandler opens https externally and denies new windows.
  // In a normal browser this opens a new tab.
  window.open(url, "_blank", "noopener,noreferrer");
}

export function openWhatsAppForPhone(raw: string | null | undefined): boolean {
  const url = buildWhatsAppUrl(raw);
  if (!url) return false;
  openExternal(url);
  return true;
}

export function WhatsAppAction({ value, className = "" }: { value: string | null | undefined; className?: string }) {
  const url = buildWhatsAppUrl(value);
  const raw = (value ?? "").trim();
  if (!raw || !url) return null;
  return (
    <button
      type="button"
      onClick={() => openExternal(url)}
      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200 hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 ${className}`}
      title="فتح محادثة واتساب"
      aria-label="فتح محادثة واتساب"
    >
      <WhatsAppGlyph className="h-4 w-4" />
    </button>
  );
}


export function PhoneNumber({
  value,
  className = "",
  showCall = false,
  variant = "inline",
  emptyText = "—",
}: Props) {
  const raw = (value ?? "").trim();
  if (!raw) {
    return <span className={`text-slate-400 ${className}`}>{emptyText}</span>;
  }
  const display = toWesternDigits(raw);

  const parsed = parsePhone(raw);
  const waUrl = buildWhatsAppUrl(raw);
  const telUrl = buildTelUrl(raw);
  const isBlock = variant === "block";

  if (!parsed.isValid || !waUrl) {
    return (
      <span dir="ltr" className={`inline-block text-slate-700 ${className}`} title={display}>
        {display}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 ${isBlock ? "flex-wrap" : ""} ${className}`}
      dir="ltr"
    >
      <a
        href={waUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          e.preventDefault();
          openExternal(waUrl);
        }}
        className="inline-flex items-center gap-1.5 rounded-md text-slate-800 hover:text-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50"
        title="فتح محادثة واتساب"
        aria-label={`فتح واتساب للرقم ${display}`}
      >
        <span className="select-text underline decoration-slate-300 underline-offset-2 hover:decoration-emerald-500">
          {display}
        </span>
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200">
          <WhatsAppGlyph className="h-3.5 w-3.5" />
        </span>
      </a>
      {showCall && telUrl ? (
        <a
          href={telUrl}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-50 text-slate-500 ring-1 ring-slate-200 hover:bg-slate-100 hover:text-slate-700"
          title="اتصال هاتفي"
          aria-label={`اتصال بالرقم ${display}`}
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          <Phone className="h-3 w-3" aria-hidden="true" />
        </a>
      ) : null}
    </span>
  );
}
