import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { formatEGP } from "@cashier/shared";
import { Icon } from "../components/Icon";
import { AppText, Button, Card, Field, LoadingState } from "../components/ui";
import { parseAmountInput, piastersToInput } from "../sales/amountInput";
import { colors, radii, spacing, typeScale } from "../theme";
import type { PaymentMethod } from "../lib/api";
import type { PayRow } from "./purchaseForm";

export type PurchasePaymentStepProps = {
  // paid-now card
  paidNowLabel?: string;
  paidNowValue: string;
  onPaidNowChange: (value: string) => void;
  paidNowPlaceholder: string;
  paidNowError?: string;
  paidNowReadOnly?: boolean;
  paidNowDisplay?: string;
  paidNowInputRef?: React.RefObject<any>;
  remainingDebtPiasters: number;
  paidHint?: string;

  // payment methods card
  methods: PaymentMethod[];
  methodsLoading?: boolean;
  methodsError?: string | null;
  payRows: PayRow[];
  amountText: Record<string, string>;
  onAmountInput: (rowId: string, text: string) => void;
  onSelectMethod: (rowId: string, account: string) => void;
  onAddPayRow: () => void;
  onRemovePayRow: (rowId: string) => void;
  paymentsError?: string;
  paidNowPiasters: number;
  totalPiasters: number;

  // totals card
  totalLabel: string;
  paidNowTotalLabel: string;
  remainingLabel?: string;
  taxRow?: { label: string; value: string } | null;
  taxError?: string | null;
};

export function PurchasePaymentStep(props: PurchasePaymentStepProps) {
  const {
    paidNowValue,
    onPaidNowChange,
    paidNowPlaceholder,
    paidNowError,
    paidNowReadOnly,
    paidNowDisplay,
    paidNowInputRef,
    remainingDebtPiasters,
    paidHint,
    methods,
    methodsLoading,
    methodsError,
    payRows,
    amountText,
    onAmountInput,
    onSelectMethod,
    onAddPayRow,
    onRemovePayRow,
    paymentsError,
    paidNowPiasters,
    totalPiasters,
    totalLabel,
    paidNowTotalLabel,
    taxRow,
    taxError,
  } = props;

  const showMethods = !methodsError && !methodsLoading && paidNowPiasters > 0;

  return (
    <>
      <Card>
        <AppText style={styles.sectionLabel}>المدفوع الآن</AppText>
        {paidNowReadOnly ? (
          <View style={styles.readonlyBox}>
            <AppText style={styles.readonlyValue}>{paidNowDisplay ?? "0.00 ج.م"}</AppText>
          </View>
        ) : (
          <Field
            label="المبلغ المدفوع الآن (ج.م)"
            value={paidNowValue}
            onChangeText={onPaidNowChange}
            keyboardType="decimal-pad"
            placeholder={paidNowPlaceholder}
            error={paidNowError}
            inputRef={paidNowInputRef}
          />
        )}
        <View style={styles.totalRow}>
          <AppText style={styles.totalLabel}>الباقي على المحل</AppText>
          <AppText style={[styles.totalValueSm, remainingDebtPiasters > 0 ? styles.debtText : null]}>
            {formatEGP(Math.max(0, remainingDebtPiasters))}
          </AppText>
        </View>
        {paidHint ? <AppText style={styles.hintText}>{paidHint}</AppText> : null}
      </Card>

      <Card>
        <AppText style={styles.sectionLabel}>طرق الدفع</AppText>
        {methodsError ? <AppText style={styles.hintText}>{methodsError} الدفع هيتم من درج المحل.</AppText> : null}
        {!methodsError && methodsLoading ? <LoadingState label="جارٍ تحميل طرق الدفع..." /> : null}
        {showMethods ? (
          <View style={styles.payBlock}>
            {payRows.map((row, idx) => (
              <View key={row.id} style={styles.payRow}>
                <View style={styles.payMethodCol}>
                  <AppText style={styles.fieldLabel}>{`طريقة الدفع ${idx + 1}`}</AppText>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.methodChips}>
                    {methods.map((m) => {
                      const selected = row.account === m.code;
                      return (
                        <Pressable
                          key={m.code}
                          style={[styles.methodChip, selected ? styles.methodChipActive : null]}
                          onPress={() => onSelectMethod(row.id, m.code)}
                          accessibilityRole="button"
                          accessibilityLabel={m.name}
                          accessibilityState={{ selected }}
                        >
                          <AppText style={[styles.methodChipText, selected ? styles.methodChipTextActive : null]}>{m.name}</AppText>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
                <View style={styles.payAmountCol}>
                  <Field
                    label="المبلغ (ج.م)"
                    value={amountText[row.id] ?? (row.amount !== null ? piastersToInput(row.amount) : "")}
                    onChangeText={(t) => onAmountInput(row.id, t)}
                    keyboardType="decimal-pad"
                    placeholder={idx === 0 && payRows.length === 1 ? (totalPiasters ? piastersToInput(paidNowPiasters) : "") : "0"}
                  />
                </View>
                {payRows.length > 1 ? (
                  <Pressable onPress={() => onRemovePayRow(row.id)} accessibilityRole="button" accessibilityLabel="حذف طريقة الدفع" style={styles.payRemove}>
                    <Icon name="x" size={18} color={colors.muted} />
                  </Pressable>
                ) : null}
              </View>
            ))}
            {methods.length > 1 ? <Button label="إضافة طريقة دفع" tone="secondary" onPress={onAddPayRow} /> : null}
            {paymentsError ? <AppText style={styles.errorText}>{paymentsError}</AppText> : null}
          </View>
        ) : null}
        {paidNowPiasters <= 0 ? <AppText style={styles.hintText}>لن يتم تسجيل دفع نقدي الآن.</AppText> : null}
      </Card>

      <Card>
        <View style={styles.totalRow}>
          <AppText style={styles.totalLabel}>الإجمالي المتوقع</AppText>
          <AppText style={styles.totalValueSm}>{totalLabel}</AppText>
        </View>
        <View style={styles.divider} />
        <View style={styles.totalRow}>
          <AppText style={styles.totalLabel}>المدفوع الآن</AppText>
          <AppText style={styles.totalValueSm}>{paidNowTotalLabel}</AppText>
        </View>
        <View style={styles.totalRow}>
          <AppText style={styles.totalLabel}>الباقي على المحل</AppText>
          <AppText style={[styles.totalValueSm, remainingDebtPiasters > 0 ? styles.debtText : null]}>
            {formatEGP(Math.max(0, remainingDebtPiasters))}
          </AppText>
        </View>
        {taxError ? <AppText style={styles.hintText}>{taxError}</AppText> : null}
        {taxRow ? (
          <View style={styles.totalRow}>
            <AppText style={styles.totalLabel}>{taxRow.label}</AppText>
            <AppText style={styles.totalValueSm}>{taxRow.value}</AppText>
          </View>
        ) : null}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  sectionLabel: { color: colors.navy, ...typeScale.body, fontWeight: "700" },
  hintText: { color: colors.muted, ...typeScale.caption },
  errorText: { color: colors.red, ...typeScale.caption },
  fieldLabel: { color: colors.text, ...typeScale.label },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  totalLabel: { color: colors.text, ...typeScale.body, fontWeight: "600" },
  totalValueSm: { color: colors.text, ...typeScale.body, fontWeight: "700" },
  divider: { height: 1, backgroundColor: colors.lineSoft },
  debtText: { color: colors.red },
  payBlock: { gap: spacing.sm },
  payRow: { gap: spacing.sm, borderWidth: 1, borderColor: colors.lineSoft, borderRadius: radii.card, padding: spacing.sm, backgroundColor: colors.graySoft },
  payMethodCol: { gap: spacing.xs },
  payAmountCol: {},
  payRemove: { alignSelf: "flex-start", padding: spacing.xs, minHeight: 44, minWidth: 44, justifyContent: "center" },
  methodChips: { gap: spacing.xs, paddingVertical: spacing.xs },
  methodChip: { minHeight: 36, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  methodChipActive: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  methodChipText: { color: colors.muted, ...typeScale.caption },
  methodChipTextActive: { color: colors.brandDark, fontWeight: "700" },
  readonlyBox: { minHeight: 48, borderRadius: radii.input, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.graySoft, paddingHorizontal: spacing.md, justifyContent: "center" },
  readonlyValue: { color: colors.text, ...typeScale.body },
});
