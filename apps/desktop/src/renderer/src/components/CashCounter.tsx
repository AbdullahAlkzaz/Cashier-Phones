import { useState } from "react";
import { egpToPiasters } from "@cashier/shared";
import { ar } from "../lib/ar";
import { Input, Money, formatAmountNumber } from "./ui";

/**
 * Denomination counter for drawers and the main safe.
 * `denominations` keys are note values ("200".."1") holding quantities, plus
 * `"loose"` holding the free amount in piasters. `total` is always piasters.
 */
export type DenominationCounts = Record<string, number>;
export type CashCount = { total: number; denominations: DenominationCounts | null };

const NOTES = [200, 100, 50, 20, 10, 5, 1] as const;
const LOOSE = "loose";
const DIGITS = "٠١٢٣٤٥٦٧٨٩";
const t = ar.accounts.cashCounter;

/** Arabic-Indic digits (and Arabic decimal separator) -> Western, so quantities stay plain integers. */
function toWestern(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(DIGITS.indexOf(d)))
    .replace(/[٫,٬]/g, ".");
}

function countOf(input: string): number {
  const value = toWestern(input).trim();
  if (!/^\d*$/.test(value)) return 0;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : 0;
}

function looseOf(input: string): number {
  return egpToPiasters(toWestern(input)) ?? 0;
}

function denominationsOf(counts: Record<string, string>, loose: string): DenominationCounts {
  return {
    ...Object.fromEntries(NOTES.map((note) => [String(note), countOf(counts[String(note)] ?? "")])),
    [LOOSE]: looseOf(loose),
  };
}

function totalOf(denominations: DenominationCounts): number {
  return Object.entries(denominations).reduce(
    (sum, [key, value]) => sum + (key === LOOSE ? value : value * Number(key) * 100),
    0,
  );
}

export function CashCounter({
  onChange,
  disabled = false,
}: {
  onChange: (value: CashCount) => void;
  disabled?: boolean;
}) {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [loose, setLoose] = useState("");

  function emit(nextCounts: Record<string, string>, nextLoose: string) {
    const denominations = denominationsOf(nextCounts, nextLoose);
    const total = totalOf(denominations);
    onChange({ total, denominations: total === 0 ? null : denominations });
  }

  const total = totalOf(denominationsOf(counts, loose));

  return (
    <div className="space-y-3 rounded-xl border border-line bg-white p-4">
      <div>
        <h3 className="text-sm font-bold text-slate-900">{t.title}</h3>
        <p className="mt-1 text-xs text-slate-500">{t.hint}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {NOTES.map((note) => {
          const qty = countOf(counts[String(note)] ?? "");
          return (
            <div key={note} className="space-y-1 rounded-lg bg-slate-50 p-2">
              <label
                htmlFor={`cash-note-${note}`}
                className="block text-xs font-semibold text-slate-600"
              >
                {note} ج.م
              </label>
              <Input
                id={`cash-note-${note}`}
                type="text"
                inputMode="numeric"
                dir="ltr"
                disabled={disabled}
                value={counts[String(note)] ?? ""}
                onChange={(event) => {
                  const next = {
                    ...counts,
                    [String(note)]: toWestern(event.target.value).replace(/[^\d]/g, ""),
                  };
                  setCounts(next);
                  emit(next, loose);
                }}
              />
              <div className="flex justify-between text-[11px] text-slate-500">
                <span>{t.count}</span>
                <span dir="ltr">{formatAmountNumber(qty * note * 100)}</span>
              </div>
            </div>
          );
        })}
        <div className="space-y-1 rounded-lg bg-slate-50 p-2">
          <label htmlFor="cash-loose" className="block text-xs font-semibold text-slate-600">
            {t.loose}
          </label>
          <Input
            id="cash-loose"
            type="text"
            inputMode="decimal"
            dir="ltr"
            disabled={disabled}
            value={loose}
            onChange={(event) => {
              const next = toWestern(event.target.value).replace(/[^\d.]/g, "");
              setLoose(next);
              emit(counts, next);
            }}
          />
          <div className="flex justify-between text-[11px] text-slate-500">
            <span>{t.line}</span>
            <span dir="ltr">{formatAmountNumber(looseOf(loose))}</span>
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between border-t border-line pt-3 text-sm font-bold text-slate-800">
        <span>{t.total}</span>
        <Money value={total} />
      </div>
    </div>
  );
}
