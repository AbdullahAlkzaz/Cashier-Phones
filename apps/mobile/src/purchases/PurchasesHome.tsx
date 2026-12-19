import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../components/Icon";
import { AppText, EmptyState } from "../components/ui";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { useRegisterQuickAction } from "../navigation/QuickActionContext";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, layout, radii, spacing, typeScale } from "../theme";
import {
  consumeAddPurchase,
  consumeOpenPurchase,
  onAddPurchaseRequest,
  requestAddPhoneOrder,
  requestAddPurchase,
} from "./intent";
import { IndividualPurchasesList } from "./IndividualPurchasesList";
import { PurchaseDetails } from "./PurchaseDetails";
import { PurchaseReturnDetails, PurchaseReturnsList } from "./PurchaseReturnsList";
import { PurchasesList } from "./PurchasesList";
import { PurchaseFormScreen } from "./PurchaseFormScreen";
import { PurchaseOrdersList } from "./PurchaseOrdersList";
import { PurchaseOrderReceiveScreen } from "./PurchaseOrderReceiveScreen";
import { purchaseTabQuickAction } from "./purchaseQuickAction";
import type {
  IndividualPurchaseListItem,
  PurchaseCreateResponse,
  PurchaseListItem,
  PurchaseReturnListItem,
} from "../lib/api";

type PurchaseTab = "invoices" | "individuals" | "returns" | "orders";

type TabDef = { key: PurchaseTab; label: string; icon: string; permission: string };

const TABS: ReadonlyArray<TabDef> = [
  { key: "invoices", label: "الفواتير", icon: "file-text", permission: "page.purchases" },
  { key: "orders", label: "تحت الطلب", icon: "clipboard-list", permission: "view.purchase_orders" },
  { key: "individuals", label: "الأفراد", icon: "user", permission: "tab.purchases.individual" },
  { key: "returns", label: "المرتجعات", icon: "rotate-ccw", permission: "tab.purchases.returns" },
];

type Mode =
  | { kind: "list" }
  | { kind: "add" }
  | { kind: "purchase"; id: number; row?: PurchaseListItem | null }
  | { kind: "individual"; id: number; row?: IndividualPurchaseListItem | null }
  | { kind: "return"; id: number; row?: PurchaseReturnListItem | null }
  | { kind: "receivePo"; id: number };

export function PurchasesHome() {
  const { can } = usePermissions();
  const tabs = TABS.filter((tab) => can(tab.permission));
  const [tab, setTab] = useState<PurchaseTab>("invoices");
  const activeTab = tabs.some((item) => item.key === tab) ? tab : tabs[0]?.key;
  const canCreate = can("action.purchase.create");
  const canManageOrders = can("action.purchase_order.manage");
  const [mode, setMode] = useState<Mode>(() => {
    const openId = consumeOpenPurchase();
    if (openId) return { kind: "purchase", id: openId, row: null };
    return consumeAddPurchase() && canCreate ? { kind: "add" } : { kind: "list" };
  });
  const [refreshTick, setRefreshTick] = useState(0);

  const quickAction = useMemo(() => {
    if (mode.kind !== "list" || !activeTab) return { kind: "default" as const };
    const choice = purchaseTabQuickAction(activeTab, {
      canCreatePurchase: canCreate,
      canManagePurchaseOrders: canManageOrders,
    });
    if (choice.kind === "hidden") return { kind: "hidden" as const };
    if (choice.kind === "new-purchase") {
      return {
        kind: "action" as const,
        action: {
          key: "new-purchase",
          label: "فاتورة شراء جديدة",
          icon: "truck",
          onPress: () => requestAddPurchase(),
        },
      };
    }
    return {
      kind: "action" as const,
      action: {
        key: "new-phone-order",
        label: "طلب هواتف جديد",
        icon: "clipboard-list",
        onPress: () => requestAddPhoneOrder(),
      },
    };
  }, [mode.kind, activeTab, canCreate, canManageOrders]);
  useRegisterQuickAction(quickAction);

  useHideTabBar(mode.kind !== "list");

  useEffect(
    () =>
      onAddPurchaseRequest(() => {
        const openId = consumeOpenPurchase();
        if (openId) { setMode({ kind: "purchase", id: openId, row: null }); return; }
        if (consumeAddPurchase() && canCreate) setMode({ kind: "add" });
      }),
    [canCreate],
  );

  const back = useCallback(() => {
    setMode({ kind: "list" });
    setRefreshTick((n) => n + 1);
  }, []);

  if (mode.kind === "add") {
    return (
      <PurchaseFormScreen
        onCancel={back}
        onSaved={(saved: PurchaseCreateResponse) => {
          setMode({ kind: "purchase", id: saved.id, row: null });
        }}
      />
    );
  }

  if (mode.kind === "purchase") {
    return <PurchaseDetails id={mode.id} initialRow={mode.row ?? null} onBack={back} />;
  }

  if (mode.kind === "individual") {
    return (
      <PurchaseDetails
        id={mode.id}
        initialRow={mode.row ?? null}
        individual
        onBack={back}
      />
    );
  }

  if (mode.kind === "return") {
    return <PurchaseReturnDetails id={mode.id} initialRow={mode.row ?? null} onBack={back} />;
  }

  if (mode.kind === "receivePo") {
    return (
      <PurchaseOrderReceiveScreen
        orderId={mode.id}
        onCancel={back}
        onDone={(invoiceId) => setMode({ kind: "purchase", id: invoiceId, row: null })}
      />
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.top}>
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
                  accessibilityLabel={item.label}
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
      {activeTab === "invoices" ? (
        <PurchasesList refreshSignal={refreshTick} onOpen={(row) => setMode({ kind: "purchase", id: row.id, row })} />
      ) : null}
      {activeTab === "orders" ? (
        <PurchaseOrdersList
          refreshSignal={refreshTick}
          onReceive={(id) => setMode({ kind: "receivePo", id })}
        />
      ) : null}
      {activeTab === "individuals" ? (
        <IndividualPurchasesList
          refreshSignal={refreshTick}
          onOpen={(row) => setMode({ kind: "individual", id: row.id, row })}
        />
      ) : null}
      {activeTab === "returns" ? (
        <PurchaseReturnsList refreshSignal={refreshTick} onOpen={(row) => setMode({ kind: "return", id: row.id, row })} />
      ) : null}
      {activeTab === undefined ? <EmptyState message="لا توجد أقسام متاحة لحسابك في المشتريات" /> : null}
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
