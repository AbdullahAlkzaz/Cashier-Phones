import { Delete, Eraser } from "lucide-react";

/** Big touch targets for PIN entry; digits are always inserted as ASCII. */
export function NumericKeypad({
  onDigit,
  onDelete,
  onClear,
  disabled = false,
}: {
  onDigit: (digit: string) => void;
  onDelete: () => void;
  onClear: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="mx-auto grid max-w-xs grid-cols-3 gap-2" dir="ltr">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
        <button
          key={digit}
          type="button"
          disabled={disabled}
          onClick={() => onDigit(digit)}
          className="h-14 rounded-xl bg-slate-100 text-xl font-bold text-slate-800 transition hover:bg-slate-200 disabled:opacity-50"
        >
          {digit}
        </button>
      ))}
      <button
        type="button"
        disabled={disabled}
        onClick={onClear}
        aria-label="مسح"
        className="flex h-14 items-center justify-center gap-1 rounded-xl bg-slate-100 text-sm font-semibold text-slate-700 transition hover:bg-slate-200 disabled:opacity-50"
      >
        <Eraser className="h-4 w-4" aria-hidden="true" /> مسح
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onDigit("0")}
        className="h-14 rounded-xl bg-slate-100 text-xl font-bold text-slate-800 transition hover:bg-slate-200 disabled:opacity-50"
      >
        0
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={onDelete}
        aria-label="حذف آخر رقم"
        className="flex h-14 items-center justify-center rounded-xl bg-slate-100 text-slate-700 transition hover:bg-slate-200 disabled:opacity-50"
      >
        <Delete className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}
