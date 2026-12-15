import { Pressable, StyleSheet, View } from "react-native";
import type { SearchResult, SearchType } from "../lib/api";
import { AppText, Card, EmptyState, ErrorBanner, LoadingState } from "../components/ui";
import { colors, spacing, typeScale } from "../theme";
import { GROUP_LABELS } from "./useGlobalSearch";

export function GlobalSearchResults({
  loading,
  error,
  hasQuery,
  items,
  groups,
  onSelect,
  isOpenable,
}: {
  loading: boolean;
  error: string | null;
  hasQuery: boolean;
  items: SearchResult[];
  groups: Array<{ type: SearchType; items: SearchResult[] }>;
  onSelect?: (item: SearchResult) => void;
  isOpenable?: (item: SearchResult) => boolean;
}) {
  return (
    <View style={styles.wrap}>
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
          {group.items.map((item) => {
            const content = (
              <Card>
                <AppText style={styles.resultTitle}>{item.title}</AppText>
                {item.subtitle ? <AppText style={styles.resultSubtitle}>{item.subtitle}</AppText> : null}
                {item.number ? <AppText style={styles.resultNumber}>رقم: {item.number}</AppText> : null}
              </Card>
            );
            const openable = onSelect ? (isOpenable ? isOpenable(item) : true) : false;
            if (!openable || !onSelect) return <View key={`${item.type}-${item.id}`}>{content}</View>;
            return (
              <Pressable
                key={`${item.type}-${item.id}`}
                accessibilityRole="button"
                accessibilityLabel={item.title}
                onPress={() => onSelect(item)}
              >
                {content}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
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
