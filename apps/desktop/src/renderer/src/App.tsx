import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./lib/api";
import { ar } from "./lib/ar";
import { Shell, type PageKey } from "./components/Shell";
import { SetupPage } from "./pages/SetupPage";
import { HomePage } from "./pages/HomePage";
import { InventoryPage } from "./pages/InventoryPage";
import { PurchasesPage } from "./pages/PurchasesPage";
import { SalesPage } from "./pages/SalesPage";
import { SuppliersPage } from "./pages/SuppliersPage";
import { RepairsPage } from "./pages/RepairsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AccountsPage } from "./pages/AccountsPage";
import { Button } from "./components/ui";
import { OwnerProvider } from "./lib/useOwner";
import { ToastProvider } from "./components/Toast";

type State =
  | { kind: "loading" }
  | { kind: "down" }
  | { kind: "setup" }
  | { kind: "ready"; shopName: string };

export default function App() {
  return (
    <OwnerProvider>
      <ToastProvider>
        <AppContent />
      </ToastProvider>
    </OwnerProvider>
  );
}

function AppContent() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [page, setPage] = useState<PageKey>(() => {
    const saved = localStorage.getItem("app.page");
    return saved && saved in ar.nav ? (saved as PageKey) : "dashboard";
  });
  useEffect(() => {
    localStorage.setItem("app.page", page);
  }, [page]);
  const bootInFlight = useRef<Promise<void> | null>(null);
  const [purchaseSupplierId, setPurchaseSupplierId] = useState<number | null>(
    null,
  );
  const [supplierFocusId, setSupplierFocusId] = useState<number | null>(null);

  const boot = useCallback(() => {
    if (bootInFlight.current) return bootInFlight.current;
    const request = (async () => {
      setState({ kind: "loading" });
      try {
        const { is_setup } = await api<{ is_setup: boolean }>("/setup/status");
        if (!is_setup) return setState({ kind: "setup" });
        const s = await api<Record<string, string>>("/settings");
        setState({ kind: "ready", shopName: s.shop_name ?? "" });
      } catch {
        setState({ kind: "down" });
      }
    })();
    bootInFlight.current = request.finally(() => {
      bootInFlight.current = null;
    });
    return bootInFlight.current;
  }, []);
  useEffect(() => {
    void boot();
  }, [boot]);

  if (state.kind === "loading")
    return (
      <div className="h-full grid place-items-center text-slate-500">
        {ar.common.loading}
      </div>
    );
  if (state.kind === "down")
    return (
      <div className="h-full grid place-items-center">
        <div className="text-center space-y-4">
          <p className="text-lg font-semibold">{ar.common.serverDown}</p>
          <Button onClick={boot}>{ar.common.retry}</Button>
        </div>
      </div>
    );
  if (state.kind === "setup") return <SetupPage onDone={boot} />;
  return (
    <Shell page={page} onNavigate={setPage} shopName={state.shopName}>
      {page === "inventory" ? (
        <InventoryPage />
      ) : page === "purchases" ? (
        <PurchasesPage
          prefillSupplierId={purchaseSupplierId}
          onPrefillUsed={() => setPurchaseSupplierId(null)}
        />
      ) : page === "sales" ? (
        <SalesPage />
      ) : page === "repairs" ? (
        <RepairsPage />
      ) : page === "accounts" ? (
        <AccountsPage
          onOpenSuppliers={(supplierId) => {
            setSupplierFocusId(supplierId ?? null);
            setPage("suppliers");
          }}
        />
      ) : page === "settings" ? (
        <SettingsPage />
      ) : page === "suppliers" ? (
        <SuppliersPage
          focusSupplierId={supplierFocusId}
          onFocusUsed={() => setSupplierFocusId(null)}
          onNewPurchase={(supplierId) => {
            setPurchaseSupplierId(supplierId);
            setPage("purchases");
          }}
        />
      ) : (
        <HomePage page={page} shopName={state.shopName} />
      )}
    </Shell>
  );
}
