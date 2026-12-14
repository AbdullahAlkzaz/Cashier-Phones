import { useId, useRef, useState } from "react";
import {
  DENOMINATIONS_PIASTERS,
  denominationLabel,
  denominationLineTotal,
  type CashCountV2,
  type DenominationCount,
} from "@cashier/shared";
import { ar } from "../lib/ar";
import { Input, Money, formatAmountNumber } from "./ui";

/**
 * Denomination counter (v2): every row is a denomination with two integer inputs,
 * packs (bundles of 100) and loose pieces. Counted as {v:2, counts:{[piasters]:{packs,loose}}}.
 */
export type CashCount = { total: number; denominations: CashCountV2 | null; invalid: boolean };

const DIGITS = "٠١٢٣٤٥٦٧٨٩";
const t = ar.accounts.cashCounter;

type Row = { packs: string; loose: string };
const EMPTY_ROW: Row = { packs: "", loose: "" };

function toWestern(input: string): string {
  return input.replace(/[٠-٩]/g, (d) => String(DIGITS.indexOf(d)));
}

/** Whole, non-negative piece count; empty means zero. Returns null when the text is invalid. */
function countOf(input: string): number | null {
  const value = toWestern(input).trim();
  if (value === "") return 0;
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

function denominationsOf(rows: Record<string, Row>): { denominations: CashCountV2; invalid: boolean } {
  let invalid = false;
  const counts: Record<string, DenominationCount> = {};
  for (const p of DENOMINATIONS_PIASTERS) {
    const row = rows[String(p)] ?? EMPTY_ROW;
    const packs = countOf(row.packs);
    const loose = countOf(row.loose);
    if (packs === null || loose === null) invalid = true;
    counts[String(p)] = { packs: packs ?? 0, loose: loose ?? 0 };
  }
  return { denominations: { v: 2, counts }, invalid };
}

function totalOf(denominations: CashCountV2): number {
  return DENOMINATIONS_PIASTERS.reduce((sum, p) => {
    const c = denominations.counts[String(p)] ?? { packs: 0, loose: 0 };
    return sum + denominationLineTotal(p, c);
  }, 0);
}

export function CashCounter({
  onChange,
  disabled = false,
  onLastFieldExit,
}: {
  onChange: (value: CashCount) => void;
  disabled?: boolean;
  /** Called when Enter is pressed in the last field: move to the reason box or the submit button. */
  onLastFieldExit?: () => void;
}) {
  const [rows, setRows] = useState<Record<string, Row>>({});
  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  const prefix = useId();

  const { denominations, invalid } = denominationsOf(rows);
  const total = totalOf(denominations);

  function emit(next: Record<string, Row>) {
    const built = denominationsOf(next);
    onChange({ total: totalOf(built.denominations), denominations: built.denominations, invalid: built.invalid });
  }

  function update(key: string, field: keyof Row, raw: string) {
    const next = { ...rows, [key]: { ...(rows[key] ?? EMPTY_ROW), [field]: raw } };
    setRows(next);
    emit(next);
  }

  function focusNext(index: number) {
    const next = inputs.current.slice(index + 1).find((el) => el && !el.disabled);
    if (next) {
      next.focus();
      next.select();
      return;
    }
    onLastFieldExit?.();
  }

  return (
    <div className="space-y-3 rounded-xl border border-line bg-white p-4">
      <div>
        <h3 className="text-sm font-bold text-slate-900">{t.title}</h3>
        <p className="mt-1 text-xs text-slate-500">{t.hint}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[460px] text-sm">
          <thead>
            <tr className="text-xs font-semibold text-slate-500">
              <th scope="col" className="px-2 py-2 text-start">
                {t.denomination}
              </th>
              <th scope="col" className="px-2 py-2 text-center">
                {t.packs}
              </th>
              <th scope="col" className="px-2 py-2 text-center">
                {t.loose}
              </th>
              <th scope="col" className="px-2 py-2 text-start">
                {t.line}
              </th>
            </tr>
          </thead>
          <tbody>
            {DENOMINATIONS_PIASTERS.map((p, rowIndex) => {
              const key = String(p);
              const label = denominationLabel(p);
              const row = rows[key] ?? EMPTY_ROW;
              const packs = countOf(row.packs);
              const loose = countOf(row.loose);
              const rowInvalid = packs === null || loose === null;
              const line = rowInvalid
                ? null
                : denominationLineTotal(p, { packs: packs ?? 0, loose: loose ?? 0 });
              const packsIndex = rowIndex * 2;
              const looseIndex = rowIndex * 2 + 1;
              return (
                <tr key={key} className="border-t border-slate-100">
                  <td className="whitespace-nowrap px-2 py-1.5 font-semibold text-slate-700">
                    <span dir="ltr">{label}</span> ج.م
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="mx-auto w-20">
                      <Input
                        ref={(el) => {
                          inputs.current[packsIndex] = el;
                        }}
                        id={`${prefix}-packs-${key}`}
                        aria-label={`${label} ج.م — ${t.packs}`}
                        aria-invalid={rowInvalid}
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        placeholder="0"
                        disabled={disabled}
                        maxLength={8}
                        value={row.packs}
                        onChange={(event) => update(key, "packs", toWestern(event.target.value))}
                        onFocus={(event) => event.target.select()}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter") return;
                          event.preventDefault();
                          focusNext(packsIndex);
                        }}
                        className="!h-10 !px-2 text-center"
                      />
                    </div>
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="mx-auto w-20">
                      <Input
                        ref={(el) => {
                          inputs.current[looseIndex] = el;
                        }}
                        id={`${prefix}-loose-${key}`}
                        aria-label={`${label} ج.م — ${t.loose}`}
                        aria-invalid={rowInvalid}
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        placeholder="0"
                        disabled={disabled}
                        maxLength={8}
                        value={row.loose}
                        onChange={(event) => update(key, "loose", toWestern(event.target.value))}
                        onFocus={(event) => event.target.select()}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter") return;
                          event.preventDefault();
                          focusNext(looseIndex);
                        }}
                        className="!h-10 !px-2 text-center"
                      />
                    </div>
                    {rowInvalid && (
                      <p className="mt-1 text-center text-[11px] font-semibold text-red-600">
                        {t.invalidRow}
                      </p>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-slate-600">
                    {line === null ? "—" : <bdi dir="ltr">{formatAmountNumber(line)}</bdi>}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-line">
              <td colSpan={3} className="px-2 py-3 text-sm font-bold text-slate-800">
                {t.total}
              </td>
              <td className="px-2 py-3">
                <Money value={total} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
