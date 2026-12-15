import { StyleSheet } from "react-native";
import { AppText, Screen, SearchBar } from "../components/ui";
import { colors } from "../theme";
import { GlobalSearchResults } from "./GlobalSearchResults";
import { useGlobalSearch } from "./useGlobalSearch";

/** The home screen: search sits at the top, as in any ordinary app. */
export function SearchScreen() {
  const { query, setQuery, items, loading, error, groups, hasQuery } = useGlobalSearch();

  return (
    <Screen>
      <AppText style={styles.pageHint}>ابحث عن أي منتج أو عميل أو فاتورة أو تذكرة</AppText>
      <SearchBar
        value={query}
        onChangeText={setQuery}
        placeholder="ابحث بالاسم أو الباركود أو رقم الهاتف أو الفاتورة"
      />
      <GlobalSearchResults
        loading={loading}
        error={error}
        hasQuery={hasQuery}
        items={items}
        groups={groups}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  pageHint: { color: colors.muted, fontSize: 13, lineHeight: 18, fontWeight: "500" },
});
