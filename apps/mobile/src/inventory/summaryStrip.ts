import { colors } from "../theme/tokens";

/** A summary cell as data (before rendering). */
export interface SummaryStripCellData {
  key: string;
  label: string;
  value: string;
  /** Optional money value (piasters) for compact display; when valid, rendered via CompactMoney. */
  valuePiasters?: number | null;
  /** The raw count: zero is always shown in grey, never in a warning colour. */
  count?: number | undefined;
  /** A color value (e.g. colors.brand). Missing/invalid falls back to the brand color. */
  tone?: string | undefined;
  selected?: boolean | undefined;
  onPress?: (() => void) | undefined;
}

/** Safe tone color: empty/missing tones fall back to brand, so a bad value never crashes or hides text. */
export function resolveSummaryTone(tone: string | undefined, count: number | undefined): string {
  if (count === 0) return colors.gray;
  return typeof tone === "string" && tone ? tone : colors.brand;
}

/** Drops missing/incomplete cells so a partial summary never renders a broken row. */
export function normalizeSummaryCells(
  cells: ReadonlyArray<SummaryStripCellData | undefined | null>,
): SummaryStripCellData[] {
  return cells.filter(
    (cell): cell is SummaryStripCellData =>
      Boolean(
        cell &&
          typeof cell.key === "string" &&
          cell.key &&
          typeof cell.label === "string" &&
          cell.label &&
          typeof cell.value === "string" &&
          cell.value.length > 0,
      ),
  );
}
