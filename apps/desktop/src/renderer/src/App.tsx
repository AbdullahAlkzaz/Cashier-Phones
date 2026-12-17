import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./lib/api";
import { ar } from "./lib/ar";
import { AuthProvider, useAuth } from "./lib/useAuth";
import { PermissionsProvider } from "./lib/usePermissions";
import { Shell, PAGE_PERMISSIONS, type PageKey } from "./components/Shell";
import { GlobalSearch } from "./components/GlobalSearch";
import { resolveSearchTarget, type OpenTarget } from "./lib/searchTargets";
import { LoginScreen } from "./components/auth/LoginScreen";
import { PairingScreen } from "./components/auth/PairingScreen";
import { LockScreen } from "./components/auth/LockScreen";
import { pairDevice } from "./lib/pairDevice";
import { SetupPage } from "./pages/SetupPage";
import { HomePage } from "./pages/HomePage";
import { DashboardPage } from "./pages/DashboardPage";
import { InventoryPage } from "./pages/InventoryPage";
import { StocktakePage } from "./pages/StocktakePage";
import { PurchasesPage } from "./pages/PurchasesPage";
import { SalesDashboard } from "./pages/SalesDashboard";
import { SuppliersPage } from "./pages/SuppliersPage";
import { CustomersPage } from "./pages/CustomersPage";
import { RepairsPage } from "./pages/RepairsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AccountPage } from "./pages/AccountPage";
import { AccountsPage } from "./pages/AccountsPage";
import { EmployeesPage } from "./pages/employees/EmployeesPage";
import { ReportsPage } from "./pages/ReportsPage";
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
  const [connecting, setConnecting] = useState(false);
  const [page, setPage] = useState<PageKey>(() => {
    const saved = localStorage.getItem("app.page");
    return saved && saved in ar.nav ? (saved as PageKey) : "dashboard";
  });
  const bootInFlight = useRef<Promise<void> | null>(null);
  const [purchaseSupplierId, setPurchaseSupplierId] = useState<number | null>(
    null,
  );
  const [receivePurchaseOrderId, setReceivePurchaseOrderId] = useState<number | null>(null);
  const [supplierFocusId, setSupplierFocusId] = useState<number | null>(null);
  // customer focus is managed inside AuthenticatedApp (debts tab)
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
      } catch (error) {
        // With "منع الصلاحيات" on, /settings answers 401/423 until someone signs in or
        // unlocks. That is not a connection failure: let the auth layer show login/lock.
        const status = (error as { status?: number } | null)?.status;
        if (status === 401 || status === 423) setState({ kind: "ready", shopName: "" });
        else setState({ kind: "down" });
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

  if (connecting)
    return (
      <PairingScreen
        defaultName={window.cashier?.deviceName}
        onPair={async (input) => {
          await pairDevice(input);
          setConnecting(false);
          await boot();
        }}
        onCancel={() => setConnecting(false)}
      />
    );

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
          <div className="flex items-center justify-center gap-3">
            <Button onClick={boot}>{ar.common.retry}</Button>
            <Button variant="ghost" onClick={() => setConnecting(true)}>
              الاتصال بجهاز الكاشير
            </Button>
          </div>
        </div>
      </div>
    );
  if (state.kind === "setup")
    return (
      <SetupPage onDone={boot} onConnect={() => setConnecting(true)} />
    );
  return (
    <AuthProvider>
      <AuthenticatedApp
        shopName={state.shopName}
        page={page}
        setPage={setPage}
        purchaseSupplierId={purchaseSupplierId}
        setPurchaseSupplierId={setPurchaseSupplierId}
        receivePurchaseOrderId={receivePurchaseOrderId}
        setReceivePurchaseOrderId={setReceivePurchaseOrderId}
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
  receivePurchaseOrderId = null,
  setReceivePurchaseOrderId,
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
  receivePurchaseOrderId?: number | null;
  setReceivePurchaseOrderId?: (id: number | null) => void;
  supplierFocusId: number | null;
  setSupplierFocusId: (id: number | null) => void;
  customerForSale?: SaleCustomer | null;
  setCustomerForSale?: (customer: SaleCustomer | null) => void;
}) {
  const auth = useAuth();
  // After sign-in the boot-time /settings call may have been refused (401/423): load the name then.
  const [loadedShop, setLoadedShop] = useState("");
  useEffect(() => {
    if (shopName || !auth.me?.user) return;
    api<Record<string, string>>("/settings")
      .then((s) => setLoadedShop(s.shop_name ?? ""))
      .catch(() => undefined);
  }, [shopName, auth.me?.user]);
  const shopLabel = shopName || loadedShop;
  const [customerFocusId, setCustomerFocusId] = useState<number | null>(null);
  // Item chosen in the global search: the target page opens it, then clears this.
  const [openTarget, setOpenTarget] = useState<OpenTarget | null>(null);
  const focusOf = (type: string) =>
    openTarget?.type === type ? openTarget.id : null;
  const clearTarget = () => setOpenTarget(null);
  function openFromSearch(hit: { type: string; id: number; route: string }) {
    const { page: next, focus } = resolveSearchTarget(hit);
    if (focus?.type === "customer") setCustomerFocusId(focus.id);
    else if (focus?.type === "supplier") setSupplierFocusId(focus.id);
    else setOpenTarget(focus);
    setPage(next as PageKey);
  }
  useEffect(() => {
    localStorage.setItem("app.page", page);
  }, [page]);

  const me = auth.me;
  const hasUser = Boolean(me?.user);
  useEffect(() => {
    if (!me?.user || me.is_owner) return;
    const needed = PAGE_PERMISSIONS[page];
    if (needed && !me.permissions.includes(needed)) {
      const firstAllowed = (Object.keys(PAGE_PERMISSIONS) as PageKey[]).find((k) =>
        me.permissions.includes(PAGE_PERMISSIONS[k] ?? ""),
      );
      setPage(firstAllowed ?? "account");
    }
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
        onPair={auth.pair}
      />
    );
  if (!me?.user) return <LoginScreen onLogin={auth.login} />;

  const content =
    page === "inventory" ? (
      <InventoryPage
        focusProductId={focusOf("product")}
        focusPhoneId={focusOf("phone")}
        onFocusUsed={clearTarget}
        onReceiveOrder={(id: number) => { setReceivePurchaseOrderId?.(id); setPage("purchases"); }}
      />
    ) : page === "purchases" ? (
      <PurchasesPage
        prefillSupplierId={purchaseSupplierId}
        onPrefillUsed={() => setPurchaseSupplierId(null)}
        receiveOrderId={receivePurchaseOrderId}
        onReceiveOrderUsed={() => setReceivePurchaseOrderId?.(null)}
        focusPurchaseId={focusOf("purchase")}
        onFocusUsed={clearTarget}
      />
    ) : page === "sales" ? (
      <SalesDashboard
        prefillCustomer={customerForSale}
        onPrefillUsed={() => setCustomerForSale?.(null)}
        focusInvoiceId={focusOf("sale")}
        onFocusUsed={clearTarget}
      />
    ) : page === "repairs" ? (
      <RepairsPage focusTicketId={focusOf("repair")} onFocusUsed={clearTarget} />
    ) : page === "accounts" ? (
      <AccountsPage
        onOpenSuppliers={(supplierId) => {
          setSupplierFocusId(supplierId ?? null);
          setPage("suppliers");
        }}
        onOpenCustomers={(customerId) => {
          setCustomerFocusId(customerId ?? null);
          setPage("customers");
        }}
        onOpenRepairs={() => setPage("repairs")}
        onOpenInventory={() => setPage("inventory")}
      />
    ) : page === "stocktake" ? (
      <StocktakePage />
    ) : page === "employees" ? (
      <EmployeesPage />
    ) : page === "account" ? (
      <AccountPage />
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
        focusCustomerId={customerFocusId}
        onFocusUsed={() => setCustomerFocusId(null)}
        onNewSale={(customer) => {
          setCustomerForSale?.(customer);
          setPage("sales");
        }}
      />
    ) : page === "reports" ? (
      <ErrorBoundary key={page} retryLabel="إعادة تحميل الصفحة">
        <ReportsPage />
      </ErrorBoundary>
    ) : page === "dashboard" ? (
      <ErrorBoundary key={page} retryLabel="إعادة تحميل الصفحة">
        <DashboardPage
          shopName={shopLabel}
          onNavigate={(next) => setPage(next)}
          onOpen={(target) => {
            setOpenTarget(target);
            setPage(target.type === "repair" ? "repairs" : "inventory");
          }}
        />
      </ErrorBoundary>
    ) : (
      <HomePage page={page as PageKey} shopName={shopLabel} />
    );

  return (
    <PermissionsProvider permissions={me.permissions} isOwner={me.is_owner}>
      <Shell
        page={page}
        onNavigate={(next) => setPage(next)}
        shopName={shopLabel}
        user={me.user}
        onLock={() => void auth.lock()}
      >
        <div className={auth.locked ? "pointer-events-none select-none blur-[3px]" : ""}>
          {content}
        </div>
        {auth.locked && (
          <LockScreen onUnlock={auth.unlock} />
        )}
        <GlobalSearch onOpen={openFromSearch} />
      </Shell>
    </PermissionsProvider>
  );
}
