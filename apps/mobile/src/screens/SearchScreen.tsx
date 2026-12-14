import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { api, type SearchResult, type SearchType } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import {
  AppText,
  Card,
  EmptyState,
  ErrorBanner,
  LoadingState,
  Screen,
  SearchBar,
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

/** The home screen: search sits at the top, as in any ordinary app. */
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
  const hasQuery = query.trim().length > 0;

  return (
    <Screen>
      <AppText style={styles.pageHint}>ابحث عن أي منتج أو عميل أو فاتورة أو تذكرة</AppText>
      <SearchBar
        value={query}
        onChangeText={setQuery}
        placeholder="ابحث بالاسم أو الباركود أو رقم الهاتف أو الفاتورة"
      />
      {loading ? <LoadingState label="جارٍ البحث..." /> : null}
      {error ? <ErrorBanner message={error} /> : null}
      {!loading && !error && !hasQuery ? (
        <Card>
          <EmptyState message="اكتب في البحث بالأعلى للوصول لأي شيء بسرعة" />
        </Card>
      ) : null}
      {!loading && !error && hasQuery && items.length === 0 ? (
        <Card>
          <EmptyState message="لا توجد نتائج مطابقة" />
        </Card>
      ) : null}
      {!loading && !error && items.length > 0 ? (
        <AppText style={styles.total}>عدد النتائج: {items.length}</AppText>
      ) : null}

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
  pageHint: { color: colors.muted, fontSize: 13, lineHeight: 18, fontWeight: "500" },
  total: { color: colors.muted, fontSize: 13 },
  group: { gap: spacing.sm },
  groupTitle: {
    color: colors.navy,
    ...typeScale.section,
    marginTop: spacing.xs,
  },
  resultTitle: { color: colors.text, fontSize: 15, fontWeight: "700" },
  resultSubtitle: { color: colors.muted, fontSize: 13 },
  resultNumber: { color: colors.brand, fontSize: 13 },
});
