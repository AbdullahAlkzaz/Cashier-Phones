import { useCallback, useEffect, useMemo, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { formatEGP } from "@cashier/shared";
import {
  AppBar,
  AppText,
  BottomSheet,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  FilterChips,
  LoadingState,
  SectionHeader,
  StatusChip,
} from "../components/ui";
import { Icon } from "../components/Icon";
import { SummaryStrip, ActiveTags } from "../inventory/parts";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { api, ApiError, type CustomerStatement, type CustomerSummary } from "../lib/api";
import { colors, layout, radii, spacing, typeScale } from "../theme";
import { useFeedback } from "../ui/FeedbackProvider";
import { CustomerCollectionSheet } from "./CustomerCollectionSheet";
import { CustomerOpeningSheet } from "./CustomerOpeningSheet";
import {
  buildCustomerInfoRows,
  buildCustomerStatusBody,
  buildStatementQuery,
  canShowCollectAction,
  canShowCustomerManageActions,
  canShowOpeningAction,
  canShowStatement,
  customerHeroBalance,
  customerStatusActionLabel,
  customerStatusChip,
  displayPhone,
  statementRowView,
  visibleStatementRows,
  type CustomerListRow,
  type StatementStatusFilter,
} from "./logic";

type DetailTab = "statement" | "invoices";

function errMsg(e: unknown): string {
  const err = e as ApiError | null;
  if (err?.code === "FORBIDDEN") return "ليس لديك صلاحية لعرض هذه البيانات";
  return err?.messageAr ?? err?.message ?? "تعذّر تحميل البيانات.";
}

export function CustomerDetailsScreen({
  customer,
  canCollect,
  canManage,
  onBack,
  onEdit,
  onChanged,
  onRowUpdated,
}: {
  customer: CustomerListRow;
  canCollect: boolean;
  canManage: boolean;
  onBack: () => void;
  onEdit: () => void;
  onChanged: () => void;
  onRowUpdated: (patch: Partial<CustomerListRow> & { id: number }) => void;
}) {
  useHideTabBar(true);
  const { toast } = useFeedback();
  const showStatement = canShowStatement(canCollect);
  const allowManage = canShowCustomerManageActions(canManage);

  const [row, setRow] = useState<CustomerListRow>(customer);
  useEffect(() => { setRow(customer); }, [customer]);

  const [summary, setSummary] = useState<CustomerSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [statement, setStatement] = useState<CustomerStatement | null>(null);
  const [statementLoading, setStatementLoading] = useState(false);
  const [statementError, setStatementError] = useState<string | null>(null);

  const [tab, setTab] = useState<DetailTab>("statement");
  const [stmtStatus, setStmtStatus] = useState<StatementStatusFilter>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [appliedDates, setAppliedDates] = useState<{ from: string; to: string }>({ from: "", to: "" });
  const [dateError, setDateError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // status toggle
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusReason, setStatusReason] = useState("");
  const [statusSaving, setStatusSaving] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  // phase 3
  const [collectOpen, setCollectOpen] = useState(false);
  const [openingOpen, setOpeningOpen] = useState(false);

  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const res = await api.getCustomerSummary(row.id);
      setSummary(res);
    } catch (e) {
      setSummaryError(errMsg(e));
      setSummary(null);
    } finally {
      setSummaryLoading(false);
    }
  }, [row.id]);

  const loadStatement = useCallback(async () => {
    if (!showStatement) return;
    const q = buildStatementQuery({ status: stmtStatus, dateFrom: appliedDates.from, dateTo: appliedDates.to });
    if ("error" in q) {
      setDateError(q.error);
      return;
    }
    setDateError(null);
    setStatementLoading(true);
    setStatementError(null);
    try {
      const res = await api.getCustomerStatement(row.id, q);
      setStatement(res);
    } catch (e) {
      setStatementError(errMsg(e));
      setStatement(null);
    } finally {
      setStatementLoading(false);
    }
  }, [appliedDates.from, appliedDates.to, row.id, showStatement, stmtStatus]);

  useEffect(() => { void loadSummary(); }, [loadSummary]);
  useEffect(() => { void loadStatement(); }, [loadStatement]);

  const isActive = row.is_active === 1 || row.is_active === true;
  const remaining = summary?.stats.remaining ?? statement?.total_remaining ?? row.remaining;
  const hero = customerHeroBalance(remaining);
  const status = customerStatusChip(row.is_active);
  const infoRows = buildCustomerInfoRows({
    phone: row.phone,
    credit_limit: summary?.stats.credit_limit ?? row.credit_limit,
    notes: row.notes,
  });
  const phone = displayPhone(row.phone);
  const showCollect = canShowCollectAction(canCollect, remaining);
  const showOpening = canShowOpeningAction({
    canManage: allowManage,
    isActive,
    openingsTotal: summary?.stats.openings_total,
  });

  const lines = statement?.lines ?? [];
  const { rows: statementRows, hasMore, remaining: remainingCount } = useMemo(
    () => visibleStatementRows(lines, expanded, 20),
    [lines, expanded],
  );

  const activeTags = useMemo(() => {
    const tags: Array<{ key: string; label: string }> = [];
    if (stmtStatus === "paid") tags.push({ key: "status", label: "مسدد" });
    if (stmtStatus === "unpaid") tags.push({ key: "status", label: "غير مسدد" });
    if (appliedDates.from) tags.push({ key: "from", label: `من ${appliedDates.from}` });
    if (appliedDates.to) tags.push({ key: "to", label: `إلى ${appliedDates.to}` });
    return tags;
  }, [appliedDates.from, appliedDates.to, stmtStatus]);

  const removeTag = (key: string) => {
    if (key === "status") setStmtStatus("all");
    if (key === "from") { setAppliedDates((c) => ({ ...c, from: "" })); setDateFrom(""); }
    if (key === "to") { setAppliedDates((c) => ({ ...c, to: "" })); setDateTo(""); }
  };

  async function submitStatusToggle() {
    if (statusSaving) return;
    setStatusSaving(true);
    setStatusError(null);
    try {
      const body = buildCustomerStatusBody(!isActive, statusReason);
      const saved = await api.setCustomerStatus(row.id, body);
      const patch: Partial<CustomerListRow> & { id: number } = {
        id: row.id,
        is_active: (saved as any).is_active ?? (!isActive ? 1 : 0),
        name: (saved as any).name ?? row.name,
        phone: (saved as any).phone ?? row.phone,
        notes: (saved as any).notes ?? row.notes,
        credit_limit: (saved as any).credit_limit ?? row.credit_limit,
      };
      setRow((cur) => ({ ...cur, ...patch }));
      onRowUpdated(patch);
      onChanged();
      setStatusOpen(false);
      setStatusReason("");
    } catch (e) {
      const err = e as ApiError | null;
      if (err?.code === "CUSTOMER_HAS_DEBT") {
        setStatusError(err.messageAr || "العميل عليه باقي ولا يمكن تعطيله قبل التحصيل.");
      } else if (err?.code === "FORBIDDEN") {
        setStatusError("ليس لديك صلاحية تعديل العملاء");
      } else {
        setStatusError(err?.messageAr ?? err?.message ?? "تعذّر تغيير حالة العميل.");
      }
    } finally {
      setStatusSaving(false);
    }
  }

  const summaryCells = [
    { key: "sales", label: "إجمالي المبيع", value: summary ? formatEGP(summary.stats.sales_total) : "—", tone: colors.text, count: summary?.stats.sales_total ?? 0 },
    { key: "openings", label: "الرصيد الافتتاحي", value: summary ? formatEGP(summary.stats.openings_total) : "—", tone: (summary?.stats.openings_total ?? 0) > 0 ? colors.amber : colors.gray, count: summary?.stats.openings_total ?? 0 },
    { key: "collected", label: "استُلم منه", value: summary ? formatEGP(summary.stats.collected) : "—", tone: colors.green, count: summary?.stats.collected ?? 0 },
  ];

  return (
    <View style={styles.root}>
      <AppBar
        title="تفاصيل العميل"
        onBack={onBack}
        actions={
          allowManage ? (
            <Pressable
              onPress={onEdit}
              accessibilityRole="button"
              accessibilityLabel="تعديل بيانات العميل"
              hitSlop={8}
              style={styles.iconAction}
            >
              <Icon name="pencil" size={20} color={colors.navy} />
            </Pressable>
          ) : null
        }
      />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Card style={styles.heroCard}>
          <View style={styles.heroTop}>
            <AppText style={styles.heroName} numberOfLines={2}>{row.name}</AppText>
            <StatusChip tone={status.tone === "active" ? "available" : "canceled"} label={status.label} />
          </View>
          {hero.tone === "muted" ? null : <AppText style={styles.heroLabel}>باقي عليه</AppText>}
          <AppText style={[styles.heroAmount, { color: hero.tone === "debt" ? colors.red : hero.tone === "credit" ? colors.green : colors.muted }]}>
            {hero.amountLabel}
          </AppText>
          {hero.caption ? (
            <AppText style={[styles.heroCaption, { color: hero.tone === "debt" ? colors.red : hero.tone === "credit" ? colors.green : colors.muted }]}>
              {hero.caption}
            </AppText>
          ) : null}
          <View style={styles.heroActions}>
            {showCollect ? (
              <Button
                label="استلم دفعة"
                onPress={() => setCollectOpen(true)}
                tone="confirm"
              />
            ) : null}
            {phone ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`اتصال بالعميل ${phone}`}
                onPress={() => { void Linking.openURL(`tel:${phone}`); }}
                style={styles.callBtn}
              >
                <Icon name="phone" size={16} color={colors.brand} />
                <AppText style={styles.callBtnText}>اتصال</AppText>
              </Pressable>
            ) : null}
          </View>
        </Card>

        {infoRows.length > 0 ? (
          <Card>
            <SectionHeader title="البيانات" />
            <View style={styles.infoList}>
              {infoRows.map((r, i) => (
                <View key={r.key} style={[styles.infoRow, i === infoRows.length - 1 ? styles.infoRowLast : null]}>
                  <AppText style={styles.infoLabel}>{r.label}</AppText>
                  <AppText style={[styles.infoValue, r.ltr ? styles.ltr : null]} numberOfLines={2}>{r.value}</AppText>
                </View>
              ))}
            </View>
          </Card>
        ) : null}

        <SummaryStrip cells={summaryCells} />
        {summaryError ? <ErrorBanner message={summaryError} onPress={() => void loadSummary()} /> : null}
        {summaryLoading && !summary ? <LoadingState label="جارٍ تحميل الملخص..." /> : null}

        {showStatement ? (
          <View style={styles.sectionBlock}>
            <View style={styles.segmented}>
              {([
                { key: "statement" as const, label: "كشف الحساب" },
                { key: "invoices" as const, label: "الفواتير" },
              ]).map((t) => {
                const active = tab === t.key;
                return (
                  <Pressable
                    key={t.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={t.label}
                    onPress={() => setTab(t.key)}
                    style={[styles.segment, active ? styles.segmentActive : null]}
                  >
                    <AppText style={[styles.segmentText, active ? styles.segmentTextActive : null]}>{t.label}</AppText>
                  </Pressable>
                );
              })}
            </View>

            {tab === "statement" ? (
              <Card>
                <View style={styles.sectionTopRow}>
                  <AppText style={styles.sectionTitle}>كشف الحساب</AppText>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="فلترة كشف الحساب"
                    onPress={() => setFiltersOpen(true)}
                    style={styles.filterBtn}
                  >
                    <Icon name="sliders-horizontal" size={18} color={colors.brand} />
                    <AppText style={styles.filterBtnText}>فلترة</AppText>
                  </Pressable>
                </View>
                <ActiveTags items={activeTags} onRemove={removeTag} />
                {dateError ? <AppText style={styles.inlineError}>{dateError}</AppText> : null}
                {statementError ? <ErrorBanner message={statementError} onPress={() => void loadStatement()} /> : null}
                {statementLoading && !statement ? (
                  <LoadingState label="جارٍ تحميل الكشف..." />
                ) : statementRows.length === 0 ? (
                  <EmptyState message="لا توجد حركات في هذه الفترة." />
                ) : (
                  <View style={styles.rowsList}>
                    {statementRows.map((r, i) => (
                      <View key={r.key} style={[styles.row, i === statementRows.length - 1 ? styles.rowLast : null]}>
                        <View style={styles.rowMain}>
                          <AppText style={styles.rowTitle} numberOfLines={1}>{r.title}</AppText>
                          <AppText style={styles.rowMeta} numberOfLines={1}>{r.meta}</AppText>
                        </View>
                        <View style={styles.rowSide}>
                          <AppText style={[styles.rowAmount, { color: r.amountTone === "debt" ? colors.red : r.amountTone === "credit" ? colors.green : colors.text }]} numberOfLines={1}>
                            {r.amountText}
                          </AppText>
                          <AppText style={styles.rowBalance} numberOfLines={1}>{r.balanceAfterText}</AppText>
                        </View>
                      </View>
                    ))}
                    {hasMore ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="عرض كل الحركات"
                        onPress={() => setExpanded(true)}
                        style={styles.showMoreBtn}
                      >
                        <AppText style={styles.showMoreText}>{`عرض الكل (${remainingCount} كمان)`}</AppText>
                      </Pressable>
                    ) : null}
                  </View>
                )}
              </Card>
            ) : (
              <Card>
                <SectionHeader title="الفواتير والرصيد الافتتاحي" />
                {statementLoading && !statement ? (
                  <LoadingState label="جارٍ التحميل..." />
                ) : (statement?.documents ?? []).length === 0 ? (
                  <EmptyState message="لا توجد فواتير." />
                ) : (
                  <View style={styles.rowsList}>
                    {(statement?.documents ?? []).map((doc, i, arr) => (
                      <View key={`${doc.doc_type}-${doc.id}`} style={[styles.row, i === arr.length - 1 ? styles.rowLast : null]}>
                        <View style={styles.rowMain}>
                          <AppText style={styles.rowTitle} numberOfLines={1}>
                            {doc.doc_type === "customer_opening" ? "رصيد افتتاحي" : "فاتورة بيع"} #{doc.number}
                          </AppText>
                          <AppText style={styles.rowMeta} numberOfLines={1}>{doc.date}</AppText>
                        </View>
                        <View style={styles.rowSide}>
                          <AppText style={styles.rowAmount} numberOfLines={1}>{formatEGP(doc.total)}</AppText>
                          <AppText style={[styles.rowBalance, { color: doc.remaining > 0 ? colors.red : colors.muted }]} numberOfLines={1}>
                            {doc.remaining > 0 ? `باقي ${formatEGP(doc.remaining)}` : "خالص"}
                          </AppText>
                        </View>
                      </View>
                    ))}
                  </View>
                )}
              </Card>
            )}
          </View>
        ) : null}

        {allowManage ? (
          <View style={styles.dangerZone}>
            {showOpening ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="تسجيل رصيد افتتاحي"
                onPress={() => setOpeningOpen(true)}
                style={styles.secondaryActionBtn}
              >
                <AppText style={styles.secondaryActionLabel}>تسجيل رصيد افتتاحي</AppText>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={customerStatusActionLabel(isActive)}
              onPress={() => { setStatusError(null); setStatusReason(""); setStatusOpen(true); }}
              style={styles.dangerTextBtn}
            >
              <AppText style={styles.dangerTextBtnLabel}>{customerStatusActionLabel(isActive)}</AppText>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>

      <BottomSheet visible={filtersOpen} onClose={() => setFiltersOpen(false)} title="فلترة كشف الحساب">
        <View style={styles.sheetBlock}>
          <AppText style={styles.sheetLabel}>حالة السداد</AppText>
          <FilterChips
            items={[
              { key: "all", label: "الكل" },
              { key: "unpaid", label: "غير مسدد" },
              { key: "paid", label: "مسدد" },
            ]}
            selected={stmtStatus}
            onSelect={(key) => setStmtStatus(key as StatementStatusFilter)}
          />
        </View>
        <Field label="من تاريخ" value={dateFrom} onChangeText={setDateFrom} placeholder="YYYY-MM-DD" />
        <Field label="إلى تاريخ" value={dateTo} onChangeText={setDateTo} placeholder="YYYY-MM-DD" />
        {dateError ? <AppText style={styles.inlineError}>{dateError}</AppText> : null}
        <View style={styles.sheetActions}>
          <Button
            label="مسح الفلاتر"
            tone="secondary"
            onPress={() => { setStmtStatus("all"); setDateFrom(""); setDateTo(""); setDateError(null); setAppliedDates({ from: "", to: "" }); }}
          />
          <Button
            label="تطبيق"
            onPress={() => {
              const q = buildStatementQuery({ status: stmtStatus, dateFrom, dateTo });
              if ("error" in q) { setDateError(q.error); return; }
              setDateError(null);
              setAppliedDates({ from: dateFrom.trim(), to: dateTo.trim() });
              setExpanded(false);
              setFiltersOpen(false);
            }}
          />
        </View>
      </BottomSheet>

      <CustomerCollectionSheet
        visible={collectOpen}
        customerId={row.id}
        customerName={row.name}
        remainingPiasters={remaining}
        onClose={() => setCollectOpen(false)}
        onDone={(_res) => {
          setCollectOpen(false);
          void loadSummary();
          void loadStatement();
          onChanged();
          toast({ message: "تم استلام الدفعة", tone: "success" });
        }}
      />
      <CustomerOpeningSheet
        visible={openingOpen}
        customerId={row.id}
        onClose={() => setOpeningOpen(false)}
        onDone={(message) => {
          setOpeningOpen(false);
          void loadSummary();
          void loadStatement();
          onChanged();
          toast({ message, tone: "success" });
        }}
      />

      <BottomSheet
        visible={statusOpen}
        onClose={() => { if (!statusSaving) setStatusOpen(false); }}
        title={isActive ? "تعطيل العميل" : "تفعيل العميل"}
      >
        <View style={styles.sheetBlock}>
          <AppText style={styles.sheetHint}>
            {isActive
              ? "العميل المعطّل مش هيظهر في فاتورة بيع جديدة. ولو عليه باقي هيترفض التعطيل."
              : "هتقدر تستخدم العميل تاني في الفواتير."}
          </AppText>
          {statusError ? <ErrorBanner message={statusError} /> : null}
          <Field
            label="السبب (اختياري)"
            value={statusReason}
            onChangeText={setStatusReason}
            placeholder="سبب التغيير"
            maxLength={300}
          />
          <View style={styles.sheetActions}>
            <Button
              label={isActive ? "تأكيد التعطيل" : "تأكيد التفعيل"}
              onPress={() => void submitStatusToggle()}
              loading={statusSaving}
              tone={isActive ? "destructive" : "confirm"}
            />
            <Button label="إلغاء" onPress={() => setStatusOpen(false)} tone="quiet" disabled={statusSaving} />
          </View>
        </View>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  content: { paddingHorizontal: layout.screenPaddingHorizontal, paddingTop: spacing.md, gap: spacing.lg, paddingBottom: spacing.xxxl },
  iconAction: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  heroCard: { gap: 2 },
  heroTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: spacing.md },
  heroName: { ...typeScale.title, color: colors.text, flex: 1 },
  heroLabel: { ...typeScale.secondary, color: colors.muted, marginTop: spacing.sm },
  heroAmount: { fontSize: 30, lineHeight: 38, fontWeight: "900" },
  heroCaption: { ...typeScale.body, fontWeight: "700" },
  heroActions: { gap: spacing.sm, marginTop: spacing.md, minHeight: 0 },
  callBtn: {
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    alignSelf: "flex-start",
  },
  callBtnText: { ...typeScale.label, color: colors.brand, fontWeight: "700" },
  infoList: { marginTop: spacing.xs },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  infoRowLast: { borderBottomWidth: 0, paddingBottom: 0 },
  infoLabel: { ...typeScale.secondary, color: colors.muted },
  infoValue: { ...typeScale.body, color: colors.text, flexShrink: 1, textAlign: "left" },
  ltr: { writingDirection: "ltr" },
  sectionBlock: { gap: spacing.md },
  segmented: {
    flexDirection: "row",
    backgroundColor: colors.graySoft,
    borderRadius: radii.input,
    padding: 4,
    gap: 4,
  },
  segment: { flex: 1, minHeight: 38, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  segmentActive: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.lineSoft },
  segmentText: { ...typeScale.label, color: colors.muted, fontWeight: "700" },
  segmentTextActive: { color: colors.text },
  sectionTopRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  sectionTitle: { ...typeScale.section, color: colors.text },
  filterBtn: { minHeight: 44, paddingHorizontal: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  filterBtnText: { ...typeScale.label, color: colors.brand, fontWeight: "700" },
  rowsList: { marginTop: spacing.xs },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  rowLast: { borderBottomWidth: 0, paddingBottom: 0 },
  rowMain: { flex: 1, gap: 2 },
  rowSide: { alignItems: "flex-end", gap: 2, maxWidth: "46%" },
  rowTitle: { ...typeScale.body, color: colors.text, fontWeight: "700" },
  rowMeta: { ...typeScale.secondary, color: colors.muted },
  rowAmount: { ...typeScale.body, fontWeight: "800" },
  rowBalance: { ...typeScale.secondary, color: colors.muted },
  showMoreBtn: { minHeight: 44, alignItems: "center", justifyContent: "center", marginTop: spacing.sm },
  showMoreText: { ...typeScale.label, color: colors.brand, fontWeight: "700" },
  dangerZone: { alignItems: "flex-start", paddingTop: spacing.sm, gap: spacing.xs },
  secondaryActionBtn: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.xs },
  secondaryActionLabel: { ...typeScale.label, color: colors.brand, fontWeight: "700" },
  dangerTextBtn: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.xs },
  dangerTextBtnLabel: { ...typeScale.label, color: colors.red, fontWeight: "700" },
  sheetBlock: { gap: spacing.md },
  sheetLabel: { ...typeScale.label, color: colors.text },
  sheetHint: { ...typeScale.body, color: colors.muted },
  sheetActions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
  inlineError: { ...typeScale.secondary, color: colors.red },
});
