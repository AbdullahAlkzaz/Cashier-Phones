import { useCallback, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { EmptyState, FilterChips, ScreenHeader } from "../components/ui";
import { api, type InventorySummary } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, layout, spacing } from "../theme";
import { visibleInventoryTabs, type InventoryTab } from "./logic";
import { PhonesList } from "./PhonesList";
import { ProductProfile } from "./ProductProfile";
import { ProductsList } from "./ProductsList";

/** Inventory for the phone: read-only products and phones, same cards and colours as the desktop page. */
export function InventoryHome() {
  const { can } = usePermissions();
  const { handleError } = useAuth();
  const tabs = visibleInventoryTabs(can);
  const [tab, setTab] = useState<InventoryTab>("products");
  const [openProductId, setOpenProductId] = useState<number | null>(null);
  const activeTab = tabs.some((item) => item.key === tab) ? tab : tabs[0]?.key;
  const canViewCost = can("view.cost");
  const canOpenProducts = can("tab.inventory.products");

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

  if (openProductId !== null && canOpenProducts) {
    return <ProductProfile id={openProductId} canViewCost={canViewCost} onBack={() => setOpenProductId(null)} />;
  }

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <ScreenHeader icon="package" title="المخزون والمنتجات" subtitle="متابعة المنتجات والأرصدة" />
        {tabs.length > 1 ? (
          <FilterChips
            items={tabs.map((item) => ({ key: item.key, label: item.label, icon: item.icon }))}
            selected={activeTab ?? "products"}
            onSelect={(key) => setTab(key as InventoryTab)}
          />
        ) : null}
      </View>
      {activeTab === "products" ? <ProductsList {...shared} onOpen={(id) => setOpenProductId(id)} /> : null}
      {activeTab === "phones" ? <PhonesList {...shared} /> : null}
      {activeTab === undefined ? <EmptyState message="لا توجد أقسام متاحة لحسابك في المخزون" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  top: {
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: layout.screenPaddingTop,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
});
