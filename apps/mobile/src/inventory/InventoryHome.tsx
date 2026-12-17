import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../components/Icon";
import { AppText, EmptyState, ErrorBanner } from "../components/ui";
import { api, type InventorySummary, type ProductProfileProduct } from "../lib/api";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, layout, radii, spacing, typeScale } from "../theme";
import { consumeAddPhone, consumeAddProduct, consumeOpenProduct, consumeOpenShortages, onAddPhoneRequest, onAddProductRequest, onOpenShortagesRequest } from "./intent";
import { visibleInventoryTabs, type InventoryTab } from "./logic";
import { PhoneFormScreen } from "./PhoneFormScreen";
import { PhonesList } from "./PhonesList";
import { ProductFormScreen } from "./ProductFormScreen";
import { ProductProfile } from "./ProductProfile";
import { ProductsList } from "./ProductsList";
import { ShortagesList } from "./ShortagesList";

type Mode =
  | { kind: "list" }
  | { kind: "add" }
  | { kind: "addPhone" }
  | { kind: "detail"; id: number }
  | { kind: "edit"; product: ProductProfileProduct };

/** Inventory for the phone: read-only products and phones, same cards and colours as the desktop page. */
export function InventoryHome() {
  const { can } = usePermissions();
  const { handleError } = useAuth();
  const tabs = visibleInventoryTabs(can);
  const [tab, setTab] = useState<InventoryTab>(() => (consumeOpenShortages() ? "shortages" : "products"));
  const canManageProducts = can("action.product.manage");
  const canManagePhones = can("action.phone.manage");
  const canExportShortages = can("action.shortages.export");
  const canManageShortages = can("action.shortages.manage");
  const [mode, setMode] = useState<Mode>(() => {
    const openProductId = consumeOpenProduct();
    if (openProductId) return { kind: "detail", id: openProductId };
    if (consumeAddProduct() && canManageProducts) return { kind: "add" };
    if (consumeAddPhone() && canManagePhones) return { kind: "addPhone" };
    return { kind: "list" };
  });
  const [detailVersion, setDetailVersion] = useState(0);
  const [listSearch, setListSearch] = useState("");
  const [listNotice, setListNotice] = useState<string | null>(null);
  const activeTab = tabs.some((item) => item.key === tab) ? tab : tabs[0]?.key;
  const canViewCost = can("view.cost");
  const canOpenProducts = can("tab.inventory.products");

  useHideTabBar(mode.kind !== "list");

  useEffect(
    () =>
      onAddProductRequest(() => {
        const openProductId = consumeOpenProduct();
        if (openProductId) { setMode({ kind: "detail", id: openProductId }); return; }
        if (consumeAddProduct() && canManageProducts) setMode({ kind: "add" });
      }),
    [canManageProducts],
  );

  useEffect(
    () =>
      onAddPhoneRequest(() => {
        if (consumeAddPhone() && canManagePhones) setMode({ kind: "addPhone" });
      }),
    [canManagePhones],
  );

  useEffect(
    () =>
      onOpenShortagesRequest(() => {
        if (consumeOpenShortages()) {
          setMode({ kind: "list" });
          setTab("shortages");
        }
      }),
    [],
  );

  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      setSummary(await api.getInventorySummary());
    } catch (apiError) {
      const view = await handleError(apiError);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      setSummaryError(view.message);
    } finally {
      setSummaryLoading(false);
    }
  }, [handleError]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const shared = {
    summary,
    summaryLoading,
    summaryError,
    canViewCost,
    onReloadSummary: () => void loadSummary(),
  };

  if (mode.kind === "add") {
    return (
      <ProductFormScreen
        product={null}
        onCancel={() => setMode({ kind: "list" })}
        onSaved={(_id, name) => {
          void loadSummary();
          setListSearch(name);
          setTab("products");
          setMode({ kind: "list" });
        }}
      />
    );
  }

  if (mode.kind === "addPhone") {
    return (
      <PhoneFormScreen
        onCancel={() => setMode({ kind: "list" })}
        onSaved={(_id, name, warning) => {
          void loadSummary();
          setListSearch(name);
          setListNotice(warning ?? null);
          setTab("phones");
          setMode({ kind: "list" });
        }}
      />
    );
  }

  if (mode.kind === "edit") {
    const id = mode.product.id;
    return (
      <ProductFormScreen
        product={mode.product}
        onCancel={() => setMode({ kind: "detail", id })}
        onSaved={() => {
          void loadSummary();
          setDetailVersion((value) => value + 1);
          setMode({ kind: "detail", id });
        }}
      />
    );
  }

  if (mode.kind === "detail" && canOpenProducts) {
    return (
      <ProductProfile
        key={`${mode.id}-${detailVersion}`}
        id={mode.id}
        canViewCost={canViewCost}
        canManage={canManageProducts}
        canManageShortages={canManageShortages}
        onBack={() => setMode({ kind: "list" })}
        onEdit={(product) => setMode({ kind: "edit", product })}
        onChanged={() => void loadSummary()}
      />
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        {listNotice ? (
          <ErrorBanner message={listNotice} onPress={() => setListNotice(null)} />
        ) : null}
        {tabs.length > 1 ? (
          <View style={styles.segment}>
            {tabs.map((item) => {
              const active = item.key === activeTab;
              return (
                <Pressable
                  key={item.key}
                  onPress={() => setTab(item.key)}
                  style={[styles.segmentBtn, active ? styles.segmentBtnActive : null]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <Icon name={item.icon} size={16} color={active ? colors.brandDark : colors.muted} />
                  <AppText style={[styles.segmentText, active ? styles.segmentTextActive : null]}>
                    {item.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
      {activeTab === "products" ? (
        <ProductsList
          {...shared}
          initialSearch={listSearch}
          onOpen={(id) => {
            if (canOpenProducts) {
              setListSearch("");
              setMode({ kind: "detail", id });
            }
          }}
        />
      ) : null}
      {activeTab === "phones" ? <PhonesList {...shared} initialSearch={listSearch} /> : null}
      {activeTab === "shortages" ? <ShortagesList {...shared} canExport={canExportShortages} canManage={canManageShortages} /> : null}
      {activeTab === undefined ? <EmptyState message="لا توجد أقسام متاحة لحسابك في المخزون" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  top: {
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: layout.screenPaddingTop,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  segment: {
    flexDirection: "row",
    backgroundColor: colors.graySoft,
    borderRadius: radii.pill,
    padding: 3,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 38,
    borderRadius: radii.pill,
  },
  segmentBtnActive: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
  segmentText: { color: colors.muted, ...typeScale.label },
  segmentTextActive: { color: colors.brandDark, fontWeight: "800" },
});
