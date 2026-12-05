import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { api, type SearchResult, type SearchType } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import {
  AppText,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingState,
  Screen,
  ScreenHeader,
  Subtitle,
} from "../components/ui";
import { colors, spacing, typeScale } from "../theme";

const SEARCH_TYPES: SearchType[] = [
  "product",
  "phone",
  "customer",
  "supplier",
  "sale",
  "purchase",
  "repair",
];

const GROUP_LABELS: Record<SearchType, string> = {
  product: "منتجات",
  phone: "هواتف",
  customer: "عملاء",
  supplier: "موردون",
  sale: "مبيعات",
  purchase: "مشتريات",
  repair: "صيانة",
};

function groupResults(items: SearchResult[]) {
  const groups = new Map<SearchType, SearchResult[]>();
  for (const item of items) {
    const list = groups.get(item.type) ?? [];
    list.push(item);
    groups.set(item.type, list);
  }
  return SEARCH_TYPES.filter((type) => groups.has(type)).map((type) => ({
    type,
    items: groups.get(type) ?? [],
  }));
}

export function SearchScreen() {
  const { handleError } = useAuth();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setItems([]);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    const timer = setTimeout(() => {
      api
        .search(q, 5)
        .then((result) => {
          if (cancelled) return;
          setItems(result.items);
          setLoading(false);
        })
        .catch(async (apiError) => {
          const view = await handleError(apiError);
          if (cancelled) return;
          if (
            view.action === "pairing" ||
            view.action === "reenterKey" ||
            view.action === "clearSession"
          ) {
            return;
          }
          setError(view.message);
          setItems([]);
          setLoading(false);
        });
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, handleError]);

  const groups = useMemo(() => groupResults(items), [items]);

  return (
    <Screen>
      <ScreenHeader icon="⌕" title="البحث" subtitle="ابحث بالاسم أو رقم الهاتف أو رقم الفاتورة" />
      <Card>
        <Subtitle>النتائج للعرض فقط.</Subtitle>
        <Field
          label="بحث"
          value={query}
          onChangeText={setQuery}
          placeholder="اكتب للبحث..."
        />
        {loading ? <LoadingState label="جارٍ البحث..." /> : null}
        {error ? <ErrorBanner message={error} /> : null}
        {!loading && !error && !query.trim() ? (
          <EmptyState message="اكتب رقم الهاتف أو اسم الصنف للبحث" />
        ) : null}
        {!loading && !error && query.trim() && items.length === 0 ? (
          <EmptyState message="لا توجد نتائج مطابقة" />
        ) : null}
        {!loading && !error && items.length > 0 ? (
          <AppText style={styles.total}>عدد النتائج: {items.length}</AppText>
        ) : null}
      </Card>

      {groups.map((group) => (
        <View key={group.type} style={styles.group}>
          <AppText style={styles.groupTitle}>{GROUP_LABELS[group.type]}</AppText>
          {group.items.map((item) => (
            <Card key={`${item.type}-${item.id}`}>
              <AppText style={styles.resultTitle}>{item.title}</AppText>
              {item.subtitle ? <AppText style={styles.resultSubtitle}>{item.subtitle}</AppText> : null}
              {item.number ? <AppText style={styles.resultNumber}>رقم: {item.number}</AppText> : null}
            </Card>
          ))}
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  total: { color: colors.muted, fontSize: 13, textAlign: "right" },
  group: { gap: spacing.sm },
  groupTitle: {
    color: colors.navy,
    ...typeScale.section,
    textAlign: "right",
    marginTop: spacing.xs,
  },
  resultTitle: { color: colors.text, fontSize: 15, fontWeight: "700", textAlign: "right" },
  resultSubtitle: { color: colors.muted, fontSize: 13, textAlign: "right" },
  resultNumber: { color: colors.brand, fontSize: 13, textAlign: "right" },
});
