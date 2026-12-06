import { useCallback, useEffect, useState } from "react";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { NewSaleScreen } from "../screens/SalesScreen";
import { usePermissions } from "../state/PermissionsProvider";
import { consumeNewSale, onNewSaleRequest } from "./intent";
import { SaleDetails } from "./SaleDetails";
import { SalesList } from "./SalesList";

type Mode = { kind: "list" } | { kind: "new" } | { kind: "detail"; id: number };

/** Sales opens on the list of invoices; "+" starts a new one on its own full screen. */
export function SalesHome() {
  const { can } = usePermissions();
  const canCreate = can("action.sale.create");
  const [mode, setMode] = useState<Mode>(() =>
    consumeNewSale() && canCreate ? { kind: "new" } : { kind: "list" },
  );
  const back = useCallback(() => setMode({ kind: "list" }), []);
  useHideTabBar(mode.kind !== "list");

  useEffect(
    () =>
      onNewSaleRequest(() => {
        if (consumeNewSale() && canCreate) setMode({ kind: "new" });
      }),
    [canCreate],
  );

  if (mode.kind === "new") return <NewSaleScreen onExit={back} />;
  if (mode.kind === "detail") return <SaleDetails id={mode.id} onBack={back} />;
  return (
    <SalesList
      onOpen={(id) => setMode({ kind: "detail", id })}
      onResume={() => (canCreate ? setMode({ kind: "new" }) : undefined)}
    />
  );
}
