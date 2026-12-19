import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as RNText,
  TextInput,
  useWindowDimensions,
  View,
  type TextInputInstance,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type { ReactElement, ReactNode, RefObject } from "react";
import { useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useConnection } from "../../state/ConnectionProvider";
import { describeConnection } from "../../lib/connectionIndicator";
import { Icon } from "../Icon";
import { colors, elevation, radii, spacing, statusColors, typeScale } from "../../theme";
import { useTabBarHidden } from "../../navigation/TabBarVisibility";
import { contentBottomPadding, layout } from "../../theme/layout";
import { getStepperState, type StepperStep } from "../../theme/stepper";
import { SkeletonList, SkeletonCard, SkeletonSummary } from "../Skeleton";
import { useDelayedFlag } from "../../ui/useDelayedFlag";
import { skeletonCount, type LoadingVariant } from "../../ui/loadingLogic";
import { formatCompactNumber } from "@cashier/shared";
import { formatMoneyDisplay, fullMoneyLabel, shouldCompactPiasters } from "../../lib/compactMoney";

export { colors } from "../../theme";
export { getStepperState, type StepperStep, type StepState } from "../../theme/stepper";

export function AppText({ maxFontSizeMultiplier, ...props }: TextProps) {
  return <RNText maxFontSizeMultiplier={maxFontSizeMultiplier ?? layout.maxFontSizeMultiplier} {...props} />;
}


export function Screen({
  children,
  scroll = true,
  contentStyle,
  extraBottomPadding = 0,
  header,
  refreshControl,
}: {
  children: ReactNode;
  scroll?: boolean;
  contentStyle?: ViewStyle;
  extraBottomPadding?: number;
  /** Fixed above the scrolling content (an AppBar). */
  header?: ReactNode;
  refreshControl?: ReactElement;
}) {
  const insets = useSafeAreaInsets();
  const barHidden = useTabBarHidden();
  // With the bottom bar hidden there is nothing to clear: keep only the phone's safe area.
  const bottom = barHidden
    ? insets.bottom + spacing.xxl + extraBottomPadding
    : contentBottomPadding({
        bottomInset: insets.bottom,
        stickyBarHeight: extraBottomPadding,
      });
  const body = scroll ? (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.screenContent, { paddingBottom: bottom }, contentStyle]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.screen, { paddingBottom: bottom }, contentStyle]}>{children}</View>
  );
  if (!header) return body;
  return (
    <View style={styles.screenWithHeader}>
      {header}
      {body}
    </View>
  );
}

/** Top bar of a full-screen page: back arrow, title and optional actions. */
const DOT_COLORS = {
  ok: colors.green,
  remote: colors.brand,
  offline: colors.red,
} as const;

export function ConnectionDot() {
  const { mode } = useConnection();
  const info = describeConnection(mode);
  const bg = info.tone === "ok" ? DOT_COLORS.ok : info.tone === "remote" ? DOT_COLORS.remote : DOT_COLORS.offline;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={info.label}
      style={[styles.connectionDot, { backgroundColor: bg }]}
    />
  );
}

export function AppBar({
  title,
  subtitle,
  onBack,
  actions,
  showConnectionDot = true,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  actions?: ReactNode;
  showConnectionDot?: boolean;
}) {
  return (
    <View style={styles.appBar}>
      {onBack ? (
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="رجوع"
          hitSlop={8}
          style={styles.appBarBack}
        >
          <Icon name="arrow-right" size={20} color={colors.navy} />
        </Pressable>
      ) : null}
      <View style={styles.appBarText}>
        <AppText style={styles.appBarTitle} numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText style={styles.appBarSubtitle} numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {actions ? <View style={styles.appBarActions}>{actions}</View> : null}
      {showConnectionDot ? <ConnectionDot /> : null}
    </View>
  );
}

export function Card({
  children,
  style,
}: {
  children: ReactNode;
  style?: ViewStyle;
}) {
  return <View style={[styles.card, elevation.card, style]}>{children}</View>;
}

export function Title({ children }: { children: ReactNode }) {
  return <AppText style={styles.title}>{children}</AppText>;
}

export function Subtitle({ children }: { children: ReactNode }) {
  return <AppText style={styles.subtitle}>{children}</AppText>;
}

type ButtonTone = "primary" | "confirm" | "quiet" | "secondary" | "destructive";

export function Button({
  label,
  onPress,
  loading = false,
  tone = "primary",
  disabled = false,
  disabledReason,
  icon,
}: {
  label: string;
  icon?: string;
  onPress: () => void | Promise<void>;
  loading?: boolean;
  tone?: ButtonTone;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const isDisabled = disabled || loading;
  return (
    <View style={styles.buttonWrap}>
      <Pressable
        style={({ pressed }) => [
          styles.button,
          tone === "confirm" ? styles.buttonConfirm : null,
          tone === "quiet" || tone === "secondary" ? styles.buttonSecondary : null,
          tone === "destructive" ? styles.buttonDestructive : null,
          pressed && !isDisabled ? styles.buttonPressed : null,
          isDisabled ? styles.buttonDisabled : null,
        ]}
        onPress={() => {
          if (!isDisabled) void onPress();
        }}
        disabled={isDisabled}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        {loading ? (
          <ActivityIndicator
            color={tone === "quiet" || tone === "secondary" ? colors.brand : colors.white}
            size="small"
          />
        ) : (
          <View style={styles.buttonContent}>
            {icon ? (
              <Icon
                name={icon}
                size={18}
                color={tone === "quiet" || tone === "secondary" ? colors.brandDark : colors.white}
              />
            ) : null}
            <AppText
              style={[
                styles.buttonText,
                tone === "quiet" || tone === "secondary" ? styles.buttonTextSecondary : null,
              ]}
            >
              {label}
            </AppText>
          </View>
        )}
      </Pressable>
      {disabled && disabledReason ? (
        <AppText style={styles.disabledReason}>{disabledReason}</AppText>
      ) : null}
    </View>
  );
}

export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  secureTextEntry,
  keyboardType,
  inputRef,
  multiline,
  maxLength,
  inputStyle,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  error?: string | null;
  secureTextEntry?: boolean;
  keyboardType?: TextInputProps["keyboardType"];
  inputRef?: RefObject<TextInputInstance | null>;
  multiline?: boolean;
  maxLength?: number;
  inputStyle?: StyleProp<TextStyle>;
}) {
  return (
    <View style={styles.field}>
      <AppText style={styles.label}>{label}</AppText>
      <TextInput
        ref={inputRef}
        style={[styles.input, multiline ? styles.inputMultiline : null, error ? styles.inputError : null, inputStyle]}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        secureTextEntry={secureTextEntry}
        keyboardType={keyboardType}
        multiline={multiline}
        maxLength={maxLength}
        autoCapitalize="none"
      />
      {error ? <AppText style={styles.fieldError}>{error}</AppText> : null}
    </View>
  );
}

export function ScreenHeader({
  title,
  subtitle,
  icon,
  actions,
}: {
  title: string;
  subtitle?: string;
  icon?: string;
  actions?: ReactNode;
}) {
  return (
    <View style={styles.screenHeader}>
      <View style={styles.screenHeaderBody}>
        {icon ? (
          <View style={styles.iconBadge}>
            <Icon name={icon} size={22} color={colors.brand} />
          </View>
        ) : null}
        <View style={styles.screenHeaderText}>
          <AppText style={styles.screenHeaderTitle}>{title}</AppText>
          {subtitle ? <AppText style={styles.screenHeaderSubtitle}>{subtitle}</AppText> : null}
        </View>
      </View>
      {actions ? <View style={styles.screenHeaderActions}>{actions}</View> : null}
    </View>
  );
}

export type StatTone = "blue" | "amber" | "red" | "green" | "neutral";

const STAT_TONES: Record<StatTone, { fg: string; bg: string }> = {
  blue: { fg: colors.brand, bg: colors.brandSoft },
  amber: { fg: colors.amber, bg: colors.amberSoft },
  red: { fg: colors.red, bg: colors.redSoft },
  green: { fg: colors.green, bg: colors.greenSoft },
  neutral: { fg: colors.gray, bg: colors.graySoft },
};

export function CompactMoney({
  piasters,
  style,
  numberOfLines = 1,
  compact = true,
  plain = false,
  minimumFontScale = 0.6,
}: {
  piasters: number | null | undefined;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  compact?: boolean;
  /** Render plain text only (no nested pressable) for use inside an existing Pressable. */
  plain?: boolean;
  minimumFontScale?: number;
}) {
  const [showFull, setShowFull] = useState(false);
  const safe = typeof piasters === "number" && Number.isInteger(piasters);
  const full = safe ? fullMoneyLabel(piasters) : "—";
  const eligible = safe && compact && shouldCompactPiasters(piasters);
  const shown = !safe
    ? "—"
    : eligible && !showFull
      ? formatMoneyDisplay(piasters, true)
      : formatMoneyDisplay(piasters, false);

  const text = (
    <AppText
      style={style}
      numberOfLines={numberOfLines}
      adjustsFontSizeToFit
      minimumFontScale={minimumFontScale}
      accessibilityLabel={full}
    >
      {shown}
    </AppText>
  );

  if (!eligible || plain) return text;
  return (
    <Pressable onLongPress={() => setShowFull((v) => !v)} accessibilityRole="text" accessibilityLabel={full} hitSlop={6}>
      {text}
    </Pressable>
  );
}

export function StatCard({
  label,
  value,
  icon,
  note,
  tone = "blue",
  selected = false,
  onPress,
  compact = false,
  digits = "western",
}: {
  label: string;
  value: string | number;
  icon?: string | undefined;
  note?: string | undefined;
  tone?: StatTone;
  selected?: boolean;
  onPress?: (() => void) | undefined;
  compact?: boolean;
  digits?: "western" | "arabic";
}) {
  const [showFull, setShowFull] = useState(false);
  const cfg = STAT_TONES[tone];
  const fullValue =
    compact && typeof value === "number"
      ? new Intl.NumberFormat("en-US").format(value)
      : undefined;
  const shown =
    compact && typeof value === "number"
      ? (showFull && fullValue ? fullValue : formatCompactNumber(value, digits))
      : value;
  const toggleFull = () => {
    if (fullValue) setShowFull((v) => !v);
  };
  const card = (
    <Card style={selected ? { ...styles.statCard, ...styles.statCardSelected } : styles.statCard}>
      <View style={styles.statText}>
        <AppText style={styles.statLabel} numberOfLines={1}>
          {label}
        </AppText>
        <AppText
          style={[styles.statValue, { color: cfg.fg }]}
          numberOfLines={compact ? undefined : 1}
          adjustsFontSizeToFit
          minimumFontScale={0.5}
        >
          {shown}
        </AppText>
        {note ? (
          <AppText style={styles.statNote} numberOfLines={1}>
            {note}
          </AppText>
        ) : null}
      </View>
      {icon ? (
        <View style={[styles.statIconTile, { backgroundColor: cfg.bg }]}>
          <Icon name={icon} size={20} color={cfg.fg} />
        </View>
      ) : null}
    </Card>
  );
  return (
    <View style={styles.statCell}>
      {onPress ? (
        <Pressable onPress={onPress} onLongPress={fullValue ? toggleFull : undefined} accessibilityRole="button" accessibilityLabel={label}>
          {card}
        </Pressable>
      ) : fullValue ? (
        <Pressable onPress={toggleFull} accessibilityRole="button" accessibilityLabel={label}>
          {card}
        </Pressable>
      ) : (
        card
      )}
    </View>
  );
}

export type StatusTone = keyof typeof statusColors;

export function StatusChip({
  tone,
  label,
  style,
}: {
  tone: StatusTone;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const cfg = statusColors[tone] ?? statusColors.canceled;
  return (
    <View style={[styles.statusChip, { backgroundColor: cfg.bg }, style]}>
      <AppText style={[styles.statusChipText, { color: cfg.fg }]}>{label ?? cfg.label}</AppText>
    </View>
  );
}

export function SectionHeader({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.sectionHeader}>
      <AppText style={styles.sectionHeaderTitle}>{title}</AppText>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} accessibilityRole="button">
          <AppText style={styles.sectionHeaderAction}>{actionLabel}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}


export function Stepper({
  steps,
  currentKey,
}: {
  steps: StepperStep[];
  currentKey: string;
}) {
  const currentIndex = steps.findIndex((s) => s.key === currentKey);
  return (
    <View style={styles.stepper}>
      {steps.map((step, idx) => {
        const state = getStepperState(steps, currentKey, idx);
        return (
          <View key={step.key} style={styles.stepperItem}>
            <View style={styles.stepperDotRow}>
              {idx > 0 ? (
                <View
                  style={[
                    styles.stepperLine,
                    idx <= currentIndex ? styles.stepperLineDone : null,
                  ]}
                />
              ) : (
                <View style={styles.stepperLineSpacer} />
              )}
              <View
                style={[
                  styles.stepperDot,
                  state === "done" ? styles.stepperDotDone : null,
                  state === "current" ? styles.stepperDotCurrent : null,
                ]}
              >
                {state === "done" ? <AppText style={styles.stepperCheck}>✓</AppText> : null}
              </View>
              {idx < steps.length - 1 ? (
                <View
                  style={[
                    styles.stepperLine,
                    idx < currentIndex ? styles.stepperLineDone : null,
                  ]}
                />
              ) : (
                <View style={styles.stepperLineSpacer} />
              )}
            </View>
            <AppText
              style={[
                styles.stepperLabel,
                state === "current" ? styles.stepperLabelCurrent : null,
                state === "done" ? styles.stepperLabelDone : null,
              ]}
            >
              {step.label}
            </AppText>
          </View>
        );
      })}
    </View>
  );
}

export function SegmentedControl({
  items,
  selected,
  onSelect,
}: {
  items: Array<{ key: string; label: string; icon?: string | undefined }>;
  selected: string;
  onSelect: (key: string) => void;
}) {
  return (
    <View style={styles.segmented}>
      {items.map((item) => {
        const active = item.key === selected;
        return (
          <Pressable
            key={item.key}
            onPress={() => onSelect(item.key)}
            style={[styles.segmentedBtn, active ? styles.segmentedBtnActive : null]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            {item.icon ? (
              <Icon name={item.icon} size={16} color={active ? colors.white : colors.muted} />
            ) : null}
            <AppText style={[styles.segmentedText, active ? styles.segmentedTextActive : null]} numberOfLines={1}>
              {item.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function FilterChips({
  items,
  selected,
  onSelect,
}: {
  items: Array<{ key: string; label: string; icon?: string | undefined }>;
  selected: string;
  onSelect: (key: string) => void;
}) {
  return (
    <ScrollView
      horizontal
      nestedScrollEnabled
      directionalLockEnabled
      showsHorizontalScrollIndicator={false}
      style={styles.filterScroll}
      contentContainerStyle={styles.filterChips}
    >
      {items.map((item) => {
        const active = item.key === selected;
        return (
          <Pressable
            key={item.key}
            onPress={() => onSelect(item.key)}
            style={[styles.filterChip, active ? styles.filterChipActive : null]}
            accessibilityRole="button"
          >
            {item.icon ? (
              <Icon name={item.icon} size={16} color={active ? colors.white : colors.muted} />
            ) : null}
            <AppText style={[styles.filterChipText, active ? styles.filterChipTextActive : null]}>
              {item.label}
            </AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function IconButton({
  icon,
  label,
  onPress,
  disabled = false,
}: {
  icon: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.searchFilterBtn, disabled ? { opacity: 0.5 } : null]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Icon name={icon} size={20} color={colors.navy} />
    </Pressable>
  );
}

export function SearchBar({
  value,
  onChangeText,
  placeholder = "بحث...",
  onFilterPress,
  onScanPress,
}: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  onFilterPress?: () => void;
  onScanPress?: () => void;
}) {
  return (
    <View style={styles.searchBar}>
      <View style={styles.searchBox}>
        <Icon name="search" size={18} color={colors.muted} />
        <TextInput
          style={styles.searchBarInput}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}

        />
      </View>
      {onScanPress ? (
        <Pressable
          onPress={onScanPress}
          style={styles.searchFilterBtn}
          accessibilityRole="button"
          accessibilityLabel="مسح باركود"
        >
          <Icon name="scan-barcode" size={20} color={colors.navy} />
        </Pressable>
      ) : null}
      {onFilterPress ? (
        <Pressable
          onPress={onFilterPress}
          style={styles.searchFilterBtn}
          accessibilityRole="button"
          accessibilityLabel="تصفية"
        >
          <Icon name="sliders-horizontal" size={20} color={colors.navy} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function ListRow({
  title,
  subtitle,
  value,
  icon,
  thumbnail,
  status,
  trailing,
  onPress,
}: {
  title: string;
  subtitle?: ReactNode;
  value?: string;
  icon?: string;
  thumbnail?: ReactNode;
  status?: { tone: StatusTone; label?: string };
  trailing?: ReactNode;
  onPress?: () => void;
}) {
  const content = (
    <View style={styles.listRow}>
      <View style={styles.listRowLeading}>
        {thumbnail ? (
          thumbnail
        ) : icon ? (
          <View style={styles.listRowIconBox}>
            <Icon name={icon} size={20} color={colors.brand} />
          </View>
        ) : null}
        <View style={styles.listRowBody}>
          <AppText style={styles.listRowTitle} numberOfLines={1}>{title}</AppText>
          {subtitle ? (
            typeof subtitle === "string" ? (
              <AppText style={styles.listRowSubtitle} numberOfLines={1}>{subtitle}</AppText>
            ) : (
              subtitle
            )
          ) : null}
        </View>
      </View>
      <View style={styles.listRowTrailing}>
        {trailing ? trailing : null}
        {!trailing && value ? <AppText style={styles.listRowValue}>{value}</AppText> : null}
        {!trailing && status ? <StatusChip tone={status.tone} label={status.label} /> : null}
      </View>
    </View>
  );
  if (onPress) {
    return (
      <Pressable onPress={onPress} accessibilityRole="button">
        {content}
      </Pressable>
    );
  }
  return content;
}

export function BottomSheet({
  visible,
  onClose,
  title,
  children,
  footer,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const maxHeight = height - insets.top - spacing.xl;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.sheetOverlay}>
        <Pressable style={styles.sheetBackdrop} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            elevation.floating,
            { maxHeight, paddingBottom: Math.max(spacing.xl, insets.bottom + spacing.md) },
          ]}
        >
          <View style={styles.sheetHandle} />
          {title ? <AppText style={styles.sheetTitle}>{title}</AppText> : null}
          {children}
          {footer ? <View style={styles.sheetFooter}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
}

export function ErrorBanner({
  message,
  onPress,
}: {
  message?: string | null;
  onPress?: () => void;
}) {
  if (!message) return null;
  const content = <AppText style={styles.errorText}>{message}</AppText>;
  return onPress ? (
    <Pressable style={styles.errorBanner} onPress={onPress} accessibilityRole="button">
      {content}
    </Pressable>
  ) : (
    <View style={styles.errorBanner}>{content}</View>
  );
}

function DelayedSkeleton({ variant }: { variant: LoadingVariant }) {
  const visible = useDelayedFlag(true, 150, 300);
  if (!visible) return <View style={styles.state} />;
  if (variant === "summary") return <SkeletonSummary />;
  if (variant === "details" || variant === "form") return <SkeletonCard lines={skeletonCount(variant)} />;
  return <SkeletonList count={skeletonCount(variant)} />;
}

export function LoadingState({ label = "جارٍ التحميل...", variant }: { label?: string; variant?: LoadingVariant }) {
  if (variant) return <DelayedSkeleton variant={variant} />;
  return (
    <View style={styles.state}>
      <ActivityIndicator color={colors.brand} />
      <AppText style={styles.stateText}>{label}</AppText>
    </View>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <View style={styles.state}>
      <AppText style={styles.stateText}>{message}</AppText>
    </View>
  );
}

const MODE_LABEL = {
  lan: "محلي",
  tailscale: "Tailscale",
  remote: "بعيد",
  none: "غير متصل",
} as const;

export function ConnectionChip() {
  const { mode } = useConnection();
  return (
    <View
      style={[
        styles.chip,
        mode === "lan" ? styles.chipLan : null,
        mode === "remote" || mode === "tailscale" ? styles.chipRemote : null,
      ]}
    >
      <AppText style={styles.chipText}>{MODE_LABEL[mode]}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "transparent" },
  screenWithHeader: { flex: 1, backgroundColor: "transparent" },
  appBar: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingVertical: spacing.sm,
    backgroundColor: colors.white,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  appBarBack: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  appBarText: { flex: 1, gap: 1 },
  appBarTitle: { color: colors.navy, ...typeScale.section },
  appBarSubtitle: { color: colors.muted, ...typeScale.secondary },
  appBarActions: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  connectionDot: { width: 10, height: 10, borderRadius: radii.pill },
  screenContent: { padding: layout.screenPaddingHorizontal, gap: spacing.sm, paddingBottom: 24 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: layout.cardPadding,
    gap: spacing.sm,
  },
  title: { color: colors.navy, ...typeScale.title },
  subtitle: { color: colors.muted, ...typeScale.body },
  buttonWrap: { gap: spacing.xs },
  button: {
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  buttonConfirm: { backgroundColor: colors.green },
  buttonSecondary: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
  buttonDestructive: { backgroundColor: colors.red },
  buttonPressed: { opacity: 0.88, transform: [{ scale: 0.995 }] },
  buttonDisabled: { opacity: 0.55 },
  buttonContent: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  buttonText: { color: colors.white, fontSize: 15, fontWeight: "700" },
  buttonTextSecondary: { color: colors.brandDark },
  disabledReason: { color: colors.muted, fontSize: 12 },
  field: { gap: spacing.sm },
  label: { color: colors.text, ...typeScale.label },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.input,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
    color: colors.text,
    fontSize: 14,
  },
  inputError: { borderColor: colors.red },
  inputMultiline: { minHeight: 96, paddingTop: spacing.md, textAlignVertical: "top" },
  fieldError: { color: colors.red, fontSize: 12 },
  screenHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  screenHeaderBody: { flexDirection: "row", alignItems: "center", gap: spacing.md, flex: 1 },
  iconBadge: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  iconBadgeText: { fontSize: 20, color: colors.brand },
  screenHeaderText: { flex: 1, gap: 2 },
  screenHeaderTitle: { color: colors.navy, ...typeScale.header },
  screenHeaderSubtitle: { color: colors.muted, ...typeScale.body },
  screenHeaderActions: { flexDirection: "row", gap: spacing.sm },
  statCell: { flexGrow: 1, flexBasis: "47%" },
  statCard: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minWidth: 0 },
  statCardSelected: { borderWidth: 2, borderColor: colors.brand },
  statText: { flex: 1, gap: 2, minWidth: 0 },
  statNote: { color: colors.muted, ...typeScale.caption },
  statIconTile: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  statTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  statLabel: { color: colors.muted, ...typeScale.label },
  statIcon: { fontSize: 18 },
  statValue: { color: colors.navy, fontSize: 22, fontWeight: "800" },
  statusChip: {
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    alignSelf: "flex-start",
    alignItems: "center",
  },
  statusChipText: { fontSize: 12, fontWeight: "700", textAlign: "center" },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionHeaderTitle: { color: colors.navy, ...typeScale.section },
  sectionHeaderAction: { color: colors.brand, ...typeScale.label },
  stepper: { flexDirection: "row", alignItems: "flex-start" },
  stepperItem: { flex: 1, alignItems: "center", gap: spacing.sm },
  stepperDotRow: { flexDirection: "row", alignItems: "center", width: "100%" },
  stepperLine: { flex: 1, height: 3, backgroundColor: colors.line, borderRadius: 2 },
  stepperLineDone: { backgroundColor: colors.brand },
  stepperLineSpacer: { flex: 1 },
  stepperDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.graySoft,
    borderWidth: 2,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperDotDone: { backgroundColor: colors.brand, borderColor: colors.brand },
  stepperDotCurrent: { backgroundColor: colors.white, borderColor: colors.brand },
  stepperCheck: { color: colors.white, fontSize: 14, fontWeight: "800" },
  stepperLabel: { color: colors.muted, fontSize: 12, textAlign: "center" },
  stepperLabelCurrent: { color: colors.brandDark, fontWeight: "700" },
  stepperLabelDone: { color: colors.navy, fontWeight: "600" },
  segmented: {
    flexDirection: "row",
    backgroundColor: colors.surface,
    borderRadius: radii.input,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: 3,
    gap: 4,
  },
  segmentedBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
    flexDirection: "row",
    gap: spacing.xs,
  },
  segmentedBtnActive: { backgroundColor: colors.brand },
  segmentedText: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  segmentedTextActive: { color: colors.white },
  filterScroll: { flexGrow: 0 },
  filterChips: { gap: spacing.sm, paddingVertical: spacing.xs },
  filterChip: {
    flexDirection: "row",
    gap: 6,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  filterChipActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  filterChipText: { color: colors.text, ...typeScale.label },
  filterChipTextActive: { color: colors.white },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  searchBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: 46,
    borderRadius: radii.input,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: spacing.md,
  },
  searchBarInput: {
    flex: 1,
    minHeight: 44,
    padding: 0,
    color: colors.text,
    fontSize: 14,
  },
  searchFilterBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
  },
  searchFilterIcon: { fontSize: 18, color: colors.navy },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    minHeight: 44,
  },
  listRowLeading: { flexDirection: "row", alignItems: "center", gap: spacing.md, flex: 1 },
  listRowIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  listRowIcon: { fontSize: 20 },
  listRowBody: { flex: 1, gap: 2 },
  listRowTitle: { color: colors.brandDark, fontSize: 14, fontWeight: "700" },
  listRowSubtitle: { color: colors.muted, fontSize: 12 },
  listRowTrailing: { alignItems: "flex-end", gap: spacing.xs },
  listRowValue: { color: colors.navy, fontSize: 14, fontWeight: "700" },
  sheetOverlay: { flex: 1, justifyContent: "flex-end" },
  sheetBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.navy,
    opacity: 0.35,
  },
  sheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: spacing.xl,
    gap: spacing.md,
    maxHeight: "85%",
  },
  sheetHandle: {
    width: 48,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.line,
    alignSelf: "center",
  },
  sheetTitle: { color: colors.navy, ...typeScale.section },
  sheetFooter: { gap: spacing.md },
  errorBanner: {
    backgroundColor: colors.redSoft,
    borderRadius: radii.input,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.red,
  },
  errorText: { color: colors.red, fontSize: 14 },
  state: { alignItems: "center", justifyContent: "center", padding: spacing.xxxl, gap: spacing.md },
  stateText: { color: colors.muted, fontSize: 14, textAlign: "center" },
  chip: {
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    backgroundColor: colors.line,
  },
  chipLan: { backgroundColor: colors.greenSoft },
  chipRemote: { backgroundColor: colors.brandSoft },
  chipText: { fontSize: 12, fontWeight: "700", color: colors.text },
});
