import { formatEGP, egpToPiasters } from "@cashier/shared";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../components/Icon";
import {
  AppText,
  Button,
  Card,
  ErrorBanner,
  Field,
  FilterChips,
  SectionHeader,
} from "../components/ui";
import { api, ApiError, type ProductListItem } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { useFeedback } from "../ui/FeedbackProvider";
import { invalidateCache } from "../lib/memoryCache";
import { colors, radii, spacing, typeScale } from "../theme";
import { toLatinDigits, type RepairDetail, type RepairPart } from "./logic";

type PartSource = "stock" | "customer" | "external";

function partName(part: RepairPart): string {
  const name = part.product_name ?? part.description ?? "—";
  const notes = [
    part.source === "customer" ? "من العميل" : null,
    part.source === "external" ? "من الخارج" : null,
    part.voided_at ? "مُرجعة" : null,
  ].filter(Boolean);
  return notes.length ? `${name} (${notes.join("، ")})` : name;
}

export function PartsCard({
  ticket,
  canSeeMoney,
  isOwner,
  canAdd,
  canVoid,
  onChanged,
}: {
  ticket: RepairDetail;
  canSeeMoney: boolean;
  isOwner: boolean;
  canAdd: boolean;
  canVoid: boolean;
  onChanged: (next: RepairDetail) => void;
}) {
  const { handleError } = useAuth();
  const { confirm: confirmDialog, toast } = useFeedback();
  const partsEditable = ticket.status === "received" || ticket.status === "in_progress";
  const showAdd = canAdd && partsEditable;
  const [source, setSource] = useState<PartSource>("stock");
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<ProductListItem[]>([]);
  const [picked, setPicked] = useState<ProductListItem | null>(null);
  const [qty, setQty] = useState("1");
  const [description, setDescription] = useState("");
  const [priceText, setPriceText] = useState("");
  const [costText, setCostText] = useState("");
  const [nonReturnable, setNonReturnable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [voidingId, setVoidingId] = useState<number | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    if (source !== "stock" || !search.trim() || picked) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .listProducts({ search: search.trim(), page: 1, page_size: 8, active: "1" })
        .then((res) => {
          if (!cancelled) setResults(res.items);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [source, search, picked]);

  function resetForm() {
    setPicked(null);
    setSearch("");
    setQty("1");
    setDescription("");
    setPriceText("");
    setCostText("");
    setNonReturnable(false);
  }

  async function addPart() {
    if (inFlight.current) return;
    setError(null);
    const n = Number(toLatinDigits(qty).trim());
    if (!Number.isInteger(n) || n < 1) {
      setError("الكمية غير صحيحة");
      return;
    }
    const body: Record<string, unknown> = { qty: n, source };
    if (source === "stock") {
      if (!picked) {
        setError("اختر القطعة من المخزون");
        return;
      }
      body.product_id = picked.id;
      if (nonReturnable) body.non_returnable = true;
    } else {
      const desc = description.trim();
      if (!desc) {
        setError(source === "customer" ? "اكتب اسم القطعة المصاحبة للجهاز" : "اكتب وصف القطعة");
        return;
      }
      body.description = desc;
      if (source === "external") {
        const price = priceText.trim() ? egpToPiasters(priceText) : 0;
        if (price === null || price < 0) {
          setError("سعر القطعة غير صحيح");
          return;
        }
        body.unit_price = price;
        if (isOwner && costText.trim()) {
          const cost = egpToPiasters(costText);
          if (cost === null || cost < 0) {
            setError("تكلفة القطعة غير صحيحة");
            return;
          }
          body.unit_cost = cost;
        }
      }
    }

    inFlight.current = true;
    setSaving(true);
    try {
      const next = await api.addRepairPart(ticket.id, body);
      invalidateCache("repairs");
      invalidateCache("products");
      onChanged(next);
      resetForm();
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.code === "TIMEOUT")) {
        setError("تعذر التأكد من إضافة القطعة. حدّث التذكرة وتأكد قبل ما تعيد المحاولة.");
      } else {
        const view = await handleError(e);
        if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession")
          setError(view.message);
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function voidPart(part: RepairPart) {
    if (inFlight.current) return;
    const label = part.product_name ?? part.description ?? "القطعة";
    const ok = await confirmDialog({
      title: "إلغاء القطعة",
      message: `تلغي "${label}" من التذكرة؟`,
      confirmLabel: "إلغاء القطعة",
      cancelLabel: "رجوع",
      tone: "danger",
    });
    if (!ok) return;
    if (inFlight.current) return;
    inFlight.current = true;
    setVoidingId(part.id);
    setError(null);
    try {
      const next = await api.voidRepairPart(ticket.id, part.id);
      invalidateCache("repairs");
      invalidateCache("products");
      onChanged(next);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.code === "TIMEOUT")) {
        setError("تعذر التأكد من إلغاء القطعة. حدّث التذكرة وتأكد قبل ما تعيد المحاولة.");
      } else {
        const view = await handleError(e);
        if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession")
          setError(view.message);
      }
    } finally {
      inFlight.current = false;
      setVoidingId(null);
    }
  }

  return (
    <Card>
      <SectionHeader title="القطع المستخدمة" />
      {error ? <ErrorBanner message={error} /> : null}
      {ticket.parts.length === 0 ? (
        <AppText style={styles.muted}>لا توجد قطع على هذه التذكرة</AppText>
      ) : (
        ticket.parts.map((part) => {
          const canVoidThis =
            partsEditable && canVoid && !part.voided_at && !(part.non_returnable === 1 && part.product_id !== null);
          return (
            <View key={part.id} style={styles.item}>
              <View style={styles.itemBody}>
                <AppText style={[styles.name, part.voided_at ? styles.voided : null]}>
                  {partName(part)}
                </AppText>
                <AppText style={styles.muted}>
                  الكمية: {part.qty}
                  {canSeeMoney ? ` · الإجمالي: ${formatEGP(part.unit_price * part.qty)}` : ""}
                  {isOwner && typeof part.cost_total === "number" ? ` · التكلفة: ${formatEGP(part.cost_total)}` : ""}
                </AppText>
              </View>
              {canVoidThis ? (
                <Pressable
                  onPress={() => void voidPart(part)}
                  disabled={voidingId === part.id}
                  accessibilityRole="button"
                  accessibilityLabel="إلغاء القطعة"
                  hitSlop={6}
                  style={styles.voidBtn}
                >
                  <Icon name="trash-2" size={16} color={colors.red} />
                </Pressable>
              ) : null}
            </View>
          );
        })
      )}

      {showAdd ? (
        <View style={styles.form}>
          <AppText style={styles.formTitle}>إضافة قطعة</AppText>
          <FilterChips
            items={[
              { key: "stock", label: "من المخزون" },
              { key: "customer", label: "مع الجهاز (من العميل)" },
              { key: "external", label: "من الخارج" },
            ]}
            selected={source}
            onSelect={(key) => {
              setSource(key as PartSource);
              setError(null);
            }}
          />

          {source === "stock" ? (
            <View style={styles.fieldGap}>
              <Field
                label="ابحث عن القطعة بالاسم أو الكود"
                value={picked ? picked.name : search}
                onChangeText={(value) => {
                  setPicked(null);
                  setSearch(value);
                }}
              />
              {results.length > 0 && !picked ? (
                <View style={styles.results}>
                  {results.map((item) => (
                    <Pressable
                      key={item.id}
                      onPress={() => {
                        setPicked(item);
                        setResults([]);
                      }}
                      style={({ pressed }) => [styles.resultRow, pressed ? styles.pressed : null]}
                    >
                      <AppText style={styles.resultName} numberOfLines={1}>{item.name}</AppText>
                      <AppText style={styles.muted}>
                        {formatEGP(item.sale_price)} · المتاح {item.current_qty}
                      </AppText>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
          ) : (
            <Field
              label={source === "customer" ? "اسم القطعة" : "وصف القطعة"}
              value={description}
              onChangeText={setDescription}
              maxLength={200}
            />
          )}

          {source === "external" ? (
            <>
              <Field
                label="السعر للعميل (ج)"
                value={priceText}
                onChangeText={(value) => setPriceText(toLatinDigits(value))}
                keyboardType="decimal-pad"
              />
              {isOwner ? (
                <Field
                  label="التكلفة (ج) — للمالك فقط"
                  value={costText}
                  onChangeText={(value) => setCostText(toLatinDigits(value))}
                  keyboardType="decimal-pad"
                />
              ) : null}
            </>
          ) : null}

          <Field
            label="الكمية"
            value={qty}
            onChangeText={(value) => setQty(toLatinDigits(value))}
            keyboardType="number-pad"
          />

          {source === "stock" ? (
            <Pressable
              onPress={() => setNonReturnable((v) => !v)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: nonReturnable }}
              style={styles.checkRow}
            >
              <View style={[styles.checkbox, nonReturnable ? styles.checkboxOn : null]}>
                {nonReturnable ? <Icon name="check" size={14} color={colors.white} /> : null}
              </View>
              <AppText style={styles.checkLabel}>غير قابلة للإرجاع للمخزون (القطعة اتفتحت أو اتطلبت مخصوص)</AppText>
            </Pressable>
          ) : null}

          {picked ? (
            <AppText style={styles.muted}>سعر القطعة للعميل: {formatEGP(picked.sale_price)} للوحدة</AppText>
          ) : null}

          <Button label={saving ? "جاري الإضافة…" : "إضافة القطعة"} loading={saving} onPress={() => void addPart()} />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.muted, ...typeScale.secondary },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    paddingTop: spacing.sm,
  },
  itemBody: { flex: 1, gap: 2 },
  name: { color: colors.text, ...typeScale.label },
  voided: { color: colors.muted, textDecorationLine: "line-through" },
  voidBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.redSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  form: {
    marginTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  formTitle: { color: colors.navy, ...typeScale.label },
  fieldGap: { gap: spacing.xs },
  results: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.input,
    backgroundColor: colors.white,
    overflow: "hidden",
  },
  resultRow: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
    gap: 2,
  },
  resultName: { color: colors.text, ...typeScale.label },
  pressed: { opacity: 0.85 },
  checkRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  checkLabel: { flex: 1, color: colors.text, ...typeScale.secondary },
});
