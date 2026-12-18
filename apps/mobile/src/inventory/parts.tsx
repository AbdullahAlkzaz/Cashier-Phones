import { Fragment, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../components/Icon";
import { AppText, CompactMoney, ErrorBanner, StatusChip, type StatusTone } from "../components/ui";
import { colors, layout, radii, spacing, typeScale } from "../theme";
import {
  normalizeSummaryCells,
  resolveSummaryTone,
  type SummaryStripCellData,
} from "./summaryStrip";

/** The centre "+" button rises above the tab bar by about this much. */
export const FAB_OVERHANG = 36;

export type SummaryStripCell = SummaryStripCellData;

type SummaryCellProps = Omit<SummaryStripCell, "key">;

function SummaryCell({ label, value, valuePiasters, count, tone, selected = false, onPress }: SummaryCellProps) {
  const valueColor = resolveSummaryTone(tone, count);
  const hasPiasters = typeof valuePiasters === "number" && Number.isInteger(valuePiasters);
  const valueNode = hasPiasters ? (
    <CompactMoney
      piasters={valuePiasters}
      style={[styles.cellValue, { color: valueColor }]}
      numberOfLines={1}
      minimumFontScale={0.7}
      plain={Boolean(onPress)}
    />
  ) : (
    <AppText
      style={[styles.cellValue, { color: valueColor }]}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.7}
    >
      {value}
    </AppText>
  );
  const body = (
    <View style={[styles.cell, selected ? styles.cellSelected : null]}>
      {valueNode}
      <AppText style={styles.cellLabel} numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
  if (!onPress) return <View style={styles.cellWrap}>{body}</View>;
  return (
    <Pressable
      style={styles.cellWrap}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label} ${value}`}
      accessibilityState={{ selected }}
    >
      {body}
    </Pressable>
  );
}

/** One summary card above a list: up to three numbers, one optional value line. */
export function SummaryStrip({
  cells,
  footer,
  error,
  onRetry,
}: {
  cells: ReadonlyArray<SummaryStripCell | undefined | null>;
  footer?: { label: string; value: string; valuePiasters?: number | null } | undefined;
  error?: string | null | undefined;
  onRetry?: (() => void) | undefined;
}) {
  const visible = normalizeSummaryCells(cells);
  if (visible.length === 0 && !error && !footer) return null;

  return (
    <View style={styles.summary}>
      {visible.length > 0 ? (
        <View style={styles.summaryRow}>
          {visible.map((cell, index) => {
            const { key, ...rest } = cell;
            return (
              <Fragment key={key}>
                {index > 0 ? <View style={styles.vDivider} /> : null}
                <SummaryCell {...rest} />
              </Fragment>
            );
          })}
        </View>
      ) : null}
      {footer ? (
        <View style={styles.footerRow}>
          <AppText style={styles.footerLabel} numberOfLines={1}>
            {footer.label}
          </AppText>
          {typeof footer.valuePiasters === "number" && Number.isInteger(footer.valuePiasters) ? (
            <CompactMoney
              piasters={footer.valuePiasters}
              style={styles.footerValue}
              numberOfLines={1}
              minimumFontScale={0.7}
            />
          ) : (
            <AppText
              style={styles.footerValue}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
            >
              {footer.value}
            </AppText>
          )}
        </View>
      ) : null}
      {error ? <ErrorBanner message={error} onPress={onRetry} /> : null}
    </View>
  );
}

/** Filters currently in force; tapping a tag removes that filter. */
export function ActiveTags({
  items,
  onRemove,
}: {
  items: Array<{ key: string; label: string }>;
  onRemove: (key: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <View style={styles.tags}>
      {items.map((item) => (
        <Pressable
          key={item.key}
          style={styles.tag}
          onPress={() => onRemove(item.key)}
          accessibilityRole="button"
          accessibilityLabel={`إزالة فلتر ${item.label}`}
        >
          <AppText style={styles.tagText}>{item.label}</AppText>
          <Icon name="x" size={14} color={colors.brandDark} />
        </Pressable>
      ))}
    </View>
  );
}

/** The small "125 منتج" line above the rows. */
export function ListCount({ text }: { text: string }) {
  return (
    <AppText style={styles.count} numberOfLines={1}>
      {text}
    </AppText>
  );
}

/** A flat list row: image, title line, two secondary lines, price and status. */
export function InventoryRow({
  title,
  badge,
  subtitle,
  secondary,
  value,
  valueColor,
  status,
  leading,
  inactive = false,
  first = false,
  onPress,
  accessibilityLabel,
}: {
  title: string;
  badge?: ReactNode;
  subtitle?: string | null | undefined;
  secondary?: string | null | undefined;
  value?: string | null | undefined;
  valueColor?: string | null | undefined;
  status?: { tone: StatusTone; label?: string | undefined } | null | undefined;
  leading?: ReactNode;
  inactive?: boolean;
  first?: boolean;
  onPress?: (() => void) | undefined;
  accessibilityLabel?: string | undefined;
}) {
  const body = (
    <View style={[styles.row, first ? styles.rowFirst : null, inactive ? styles.rowInactive : null]}>
      {leading}
      <View style={styles.rowBody}>
        <View style={styles.titleLine}>
          <AppText style={styles.rowTitle} numberOfLines={1}>
            {title}
          </AppText>
          {badge}
        </View>
        {subtitle ? (
          <AppText style={styles.rowSecondary} numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
        {secondary ? (
          <AppText style={styles.rowSecondary} numberOfLines={1}>
            {secondary}
          </AppText>
        ) : null}
      </View>
      <View style={styles.rowSide}>
        {value ? (
          <AppText style={[styles.rowValue, valueColor ? { color: valueColor } : null]} numberOfLines={1}>
            {value}
          </AppText>
        ) : null}
        {status ? <StatusChip tone={status.tone} label={status.label} /> : null}
      </View>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => (pressed ? styles.rowPressed : null)}
    >
      {body}
    </Pressable>
  );
}

/** Chip selector used inside filter sheets and small segmented groups. */
export function ChipWrap({
  items,
  selected,
  onSelect,
}: {
  items: Array<{ key: string; label: string }>;
  selected: string;
  onSelect: (key: string) => void;
}) {
  return (
    <View style={styles.chipWrap}>
      {items.map((item) => {
        const active = item.key === selected;
        return (
          <Pressable
            key={item.key}
            onPress={() => onSelect(item.key)}
            style={[styles.chip, active ? styles.chipActive : null]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <AppText style={[styles.chipText, active ? styles.chipTextActive : null]}>{item.label}</AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  summary: {
    marginHorizontal: layout.screenPaddingHorizontal,
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.sm,
    gap: spacing.sm,
  },
  summaryRow: { flexDirection: "row", alignItems: "stretch" },
  cellWrap: { flex: 1 },
  cell: { alignItems: "center", gap: 2, paddingVertical: spacing.sm, borderRadius: 12 },
  cellSelected: { backgroundColor: colors.brandSoft },
  cellValue: { ...typeScale.title },
  cellLabel: { color: colors.muted, ...typeScale.caption },
  vDivider: { width: 1, backgroundColor: colors.lineSoft, marginVertical: spacing.sm },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  footerLabel: { color: colors.muted, ...typeScale.secondary },
  footerValue: { flexShrink: 1, color: colors.navy, ...typeScale.label, fontWeight: "800" },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  tag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 30,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.brandSoft,
  },
  tagText: { color: colors.brandDark, ...typeScale.caption },
  count: { color: colors.muted, ...typeScale.caption, paddingHorizontal: layout.screenPaddingHorizontal },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.white,
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  rowFirst: { borderTopWidth: 1, borderTopColor: colors.lineSoft },
  rowPressed: { backgroundColor: colors.brandSoft },
  rowInactive: { backgroundColor: colors.graySoft },
  rowBody: { flex: 1, gap: 2 },
  titleLine: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rowTitle: { flexShrink: 1, color: colors.text, ...typeScale.section },
  rowSecondary: { color: colors.muted, ...typeScale.secondary },
  rowSide: { alignItems: "flex-end", gap: spacing.xs, maxWidth: "38%" },
  rowValue: { color: colors.navy, ...typeScale.label, fontWeight: "800" },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  chipActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { color: colors.text, ...typeScale.label },
  chipTextActive: { color: colors.white },
});
