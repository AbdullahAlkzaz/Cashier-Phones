import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./lib/api";
import { ar } from "./lib/ar";
import { AuthProvider, useAuth } from "./lib/useAuth";
import { PermissionsProvider } from "./lib/usePermissions";
import { Shell, PAGE_PERMISSIONS, type PageKey } from "./components/Shell";
import { GlobalSearch } from "./components/GlobalSearch";
import { LoginScreen } from "./components/auth/LoginScreen";
import { PairingScreen } from "./components/auth/PairingScreen";
import { LockScreen } from "./components/auth/LockScreen";
import { SetupPage } from "./pages/SetupPage";
import { HomePage } from "./pages/HomePage";
import { InventoryPage } from "./pages/InventoryPage";
import { PurchasesPage } from "./pages/PurchasesPage";
import { SalesDashboard } from "./pages/SalesDashboard";
import { SuppliersPage } from "./pages/SuppliersPage";
import { CustomersPage } from "./pages/CustomersPage";
import { RepairsPage } from "./pages/RepairsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AccountsPage } from "./pages/AccountsPage";
import { EmployeesPage } from "./pages/employees/EmployeesPage";
import { Button } from "./components/ui";
import { OwnerProvider } from "./lib/useOwner";
import { ToastProvider } from "./components/Toast";
import { ErrorBoundary } from "./components/ErrorBoundary";
import type { SaleCustomer } from "./lib/customers";

type State =
  | { kind: "loading" }
  | { kind: "down" }
  | { kind: "setup" }
  | { kind: "ready"; shopName: string };

export default function App() {
  return (
    <ErrorBoundary retryLabel="إعادة المحاولة">
      <OwnerProvider>
        <ToastProvider>
          <AppContent />
        </ToastProvider>
      </OwnerProvider>
    </ErrorBoundary>
  );
}

function AppContent() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [page, setPage] = useState<PageKey>(() => {
    const saved = localStorage.getItem("app.page");
    return saved && saved in ar.nav ? (saved as PageKey) : "dashboard";
  });
  const bootInFlight = useRef<Promise<void> | null>(null);
  const [purchaseSupplierId, setPurchaseSupplierId] = useState<number | null>(
    null,
  );
  const [supplierFocusId, setSupplierFocusId] = useState<number | null>(null);
  const [customerForSale, setCustomerForSale] = useState<SaleCustomer | null>(
    null,
  );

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
    <AuthProvider>
      <AuthenticatedApp
        shopName={state.shopName}
        page={page}
        setPage={setPage}
        purchaseSupplierId={purchaseSupplierId}
        setPurchaseSupplierId={setPurchaseSupplierId}
        supplierFocusId={supplierFocusId}
        setSupplierFocusId={setSupplierFocusId}
        customerForSale={customerForSale}
        setCustomerForSale={setCustomerForSale}
      />
    </AuthProvider>
  );
}

export function AuthenticatedApp({
  shopName,
  page,
  setPage,
  purchaseSupplierId,
  setPurchaseSupplierId,
  supplierFocusId,
  setSupplierFocusId,
  customerForSale = null,
  setCustomerForSale,
}: {
  shopName: string;
  page: PageKey;
  setPage: (page: PageKey) => void;
  purchaseSupplierId: number | null;
  setPurchaseSupplierId: (id: number | null) => void;
  supplierFocusId: number | null;
  setSupplierFocusId: (id: number | null) => void;
  customerForSale?: SaleCustomer | null;
  setCustomerForSale?: (customer: SaleCustomer | null) => void;
}) {
  const auth = useAuth();
  useEffect(() => {
    localStorage.setItem("app.page", page);
  }, [page]);

  const me = auth.me;
  const hasUser = Boolean(me?.user);
  useEffect(() => {
    if (!me?.user || me.is_owner) return;
    const needed = PAGE_PERMISSIONS[page];
    if (needed && !me.permissions.includes(needed)) setPage("dashboard");
  }, [me, page, setPage]);

  // All hooks run before any early return; the login guard lives inside the effect.
  if (auth.status === "loading")
    return (
      <div className="h-full grid place-items-center text-slate-500">
        {ar.common.loading}
      </div>
    );
  if (auth.pairingNeeded)
    return (
      <PairingScreen
        defaultName={window.cashier?.deviceName}
        defaultLanKey={window.cashier?.accessKey}
        onPair={auth.pair}
      />
    );
  if (!me?.user) return <LoginScreen onLogin={auth.login} />;

  const content =
    page === "inventory" ? (
      <InventoryPage />
    ) : page === "purchases" ? (
      <PurchasesPage
        prefillSupplierId={purchaseSupplierId}
        onPrefillUsed={() => setPurchaseSupplierId(null)}
      />
    ) : page === "sales" ? (
      <SalesDashboard
        prefillCustomer={customerForSale}
        onPrefillUsed={() => setCustomerForSale?.(null)}
      />
    ) : page === "repairs" ? (
      <RepairsPage />
    ) : page === "accounts" ? (
      <AccountsPage
        onOpenSuppliers={(supplierId) => {
          setSupplierFocusId(supplierId ?? null);
          setPage("suppliers");
        }}
      />
    ) : page === "employees" ? (
      <EmployeesPage />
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
    ) : page === "customers" ? (
      <CustomersPage
        onNewSale={(customer) => {
          setCustomerForSale?.(customer);
          setPage("sales");
        }}
      />
    ) : (
      <HomePage page={page as PageKey} shopName={shopName} />
    );

  return (
    <PermissionsProvider permissions={me.permissions} isOwner={me.is_owner}>
      <Shell
        page={page}
        onNavigate={(next) => setPage(next)}
        shopName={shopName}
        user={me.user}
        onLock={() => void auth.lock()}
        onLogout={() => void auth.logout()}
      >
        <div className={auth.locked ? "pointer-events-none select-none blur-[3px]" : ""}>
          {content}
        </div>
        {auth.locked && (
          <LockScreen onUnlock={auth.unlock} />
        )}
        <GlobalSearch onNavigate={(next) => setPage(next as PageKey)} />
      </Shell>
    </PermissionsProvider>
  );
}
