import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { api } from "../lib/api";
import { colors, radii, spacing, typeScale } from "../theme";
import { AppText, Field } from "./ui";
import {
  CATALOG_DEBOUNCE_MS,
  CATALOG_LIMIT,
  canSearchCatalog,
  mapCatalogSuggestions,
  normalizeCatalogQuery,
  shouldApplyCatalogResponse,
  type CatalogSuggestion,
} from "../catalog/logic";

type Props = {
  label: string;
  placeholder?: string;
  value: string;
  error?: string;
  onChangeText: (text: string) => void;
  onPick: (item: CatalogSuggestion) => void;
  /** When value equals selectedLabel, suppress re-search (just picked). */
  selectedLabel?: string | null;
};

export function DeviceModelPicker({
  label,
  placeholder,
  value,
  error,
  onChangeText,
  onPick,
  selectedLabel = null,
}: Props) {
  const [suggestions, setSuggestions] = useState<CatalogSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const reqRef = useRef(0);

  useEffect(() => {
    const q = normalizeCatalogQuery(value);
    if ((selectedLabel && value === selectedLabel) || !canSearchCatalog(q) || unavailable) {
      reqRef.current += 1;
      setSuggestions([]);
      setLoading(false);
      setSearchedQuery("");
      return;
    }
    const id = ++reqRef.current;
    setLoading(true);
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await api.searchDeviceCatalog(q, CATALOG_LIMIT);
          if (!shouldApplyCatalogResponse(id, reqRef.current, q, normalizeCatalogQuery(value))) return;
          setSuggestions(mapCatalogSuggestions(res, CATALOG_LIMIT));
          setSearchedQuery(q);
        } catch {
          if (id !== reqRef.current) return;
          // 403/شبكة: fallback صامت لنص حر بدون منع الحفظ.
          setUnavailable(true);
          setSuggestions([]);
          setOpen(false);
          setSearchedQuery("");
        } finally {
          if (id === reqRef.current) setLoading(false);
        }
      })();
    }, CATALOG_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [value, unavailable, selectedLabel]);

  function handleChange(text: string) {
    setOpen(true);
    onChangeText(text);
  }

  function handlePick(item: CatalogSuggestion) {
    setSuggestions([]);
    setOpen(false);
    setSearchedQuery("");
    onPick(item);
  }

  const showBox = open && canSearchCatalog(value) && !unavailable;
  const showEmpty = !loading && suggestions.length === 0 && searchedQuery === normalizeCatalogQuery(value);

  return (
    <View style={styles.wrap}>
      <Field
        label={label}
        value={value}
        onChangeText={handleChange}
        error={error}
        maxLength={120}
        placeholder={placeholder}
      />
      {showBox ? (
        <View style={styles.box}>
          {loading ? (
            <View style={styles.row}>
              <ActivityIndicator size="small" color={colors.brand} />
              <AppText style={styles.muted}>جارٍ البحث...</AppText>
            </View>
          ) : null}
          {!loading && suggestions.length > 0
            ? suggestions.map((item) => (
                <Pressable
                  key={String(item.model_id)}
                  onPress={() => handlePick(item)}
                  accessibilityRole="button"
                  style={styles.item}
                >
                  <AppText style={styles.itemText} numberOfLines={1}>
                    {item.label}
                  </AppText>
                </Pressable>
              ))
            : null}
          {showEmpty ? (
            <View style={styles.row}>
              <AppText style={styles.muted}>مفيش موديل بالاسم ده، اكتب اسم الجهاز كما هو</AppText>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  box: {
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: radii.input,
    backgroundColor: colors.white,
    overflow: "hidden",
  },
  row: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  item: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    justifyContent: "center",
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  itemText: { color: colors.text, ...typeScale.body, writingDirection: "ltr", textAlign: "left" },
  muted: { color: colors.muted, ...typeScale.secondary },
});
