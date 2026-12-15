import { useCallback, useEffect, useState } from "react";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { NewSaleScreen } from "../screens/SalesScreen";
import { usePermissions } from "../state/PermissionsProvider";
import { consumeNewSale, consumeOpenSale, onNewSaleRequest } from "./intent";
import { SaleDetails } from "./SaleDetails";
import { SaleReturn } from "./SaleReturn";
import { SalesList } from "./SalesList";

type Mode = { kind: "list" } | { kind: "new" } | { kind: "detail"; id: number; refresh?: number } | { kind: "return"; id: number; number: number };

/** Sales opens on the list of invoices; "+" starts a new one on its own full screen. */
export function SalesHome() {
  const { can } = usePermissions();
  const canCreate = can("action.sale.create");
  const [mode, setMode] = useState<Mode>(() => {
    const openId = consumeOpenSale();
    if (openId) return { kind: "detail", id: openId };
    return consumeNewSale() && canCreate ? { kind: "new" } : { kind: "list" };
  });
  const back = useCallback(() => setMode({ kind: "list" }), []);
  useHideTabBar(mode.kind !== "list");

  useEffect(
    () =>
      onNewSaleRequest(() => {
        const openId = consumeOpenSale();
        if (openId) { setMode({ kind: "detail", id: openId }); return; }
        if (consumeNewSale() && canCreate) setMode({ kind: "new" });
      }),
    [canCreate],
  );

  if (mode.kind === "new") return <NewSaleScreen onExit={back} />;
  if (mode.kind === "return")
    return (
      <SaleReturn
        saleId={mode.id}
        saleNumber={mode.number}
        onBack={() => setMode({ kind: "detail", id: mode.id, refresh: Date.now() })}
        onDone={() => setMode({ kind: "detail", id: mode.id, refresh: Date.now() })}
      />
    );
  if (mode.kind === "detail")
    return (
      <SaleDetails
        id={mode.id}
        refreshKey={mode.refresh}
        onBack={back}
        onReturn={(sale) => setMode({ kind: "return", id: sale.id, number: sale.number })}
      />
    );
  return (
    <SalesList
      onOpen={(id) => setMode({ kind: "detail", id })}
      onResume={() => (canCreate ? setMode({ kind: "new" }) : undefined)}
    />
  );
}
