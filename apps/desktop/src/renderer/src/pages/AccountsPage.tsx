import { clearQuickAction, peekQuickAction } from "../lib/quickActions";
import { useCallback, useEffect, useState } from "react";
import { ClipboardCheck, HandCoins, History, Landmark, PieChart, Receipt, Wallet } from "lucide-react";
import { api } from "../lib/api";
import { ar } from "../lib/ar";
import { usePermissions, useVisibleTabs } from "../lib/usePermissions";
import { PageHeader } from "../components/PageHeader";
import { Tabs, type TabItem } from "../components/Tabs";
import { Button, Card } from "../components/ui";
import { ClosingTab } from "./accounts/ClosingTab";
import { CashboxTab } from "./accounts/CashboxTab";
import { ExpensesTab } from "./accounts/ExpensesTab";
import { ClosingsLogTab } from "./accounts/ClosingsLogTab";
import { WalletsTab } from "./accounts/WalletsTab";
import { DebtsTab } from "./accounts/DebtsTab";
import { FinancialPositionTab } from "./accounts/FinancialPositionTab";
import { ErrorBox, errorText, type Account } from "./accounts/shared";

const t = ar.accounts;
const TAB_KEYS = ["closing", "cashbox", "expenses", "log", "wallets", "debts", "financial"] as const;
type TabKey = (typeof TAB_KEYS)[number];
const TAB_SUBTITLES: Partial<Record<TabKey, string>> = {
  closing: "عدّ درج اليوم، واعتمد الفرق إن وجد",
  cashbox: "أرصدة الخزائن والمحافظ وحركة كل حساب",
  expenses: "المصروفات والمرتبات وسجلها",
  log: "سجل التقفيلات السابقة والمراجعة",
  wallets: "أرقام المحافظ وإنستاباي وأرصدتها",
  debts: "لينا عند الناس وعلينا للموردين — بالأرقام وبساطة",
  financial: "صورة سريعة للمحل: النقدية والمخزون والديون",
};
const isTab = (key: string): key is TabKey =>
  (TAB_KEYS as readonly string[]).includes(key);

export function AccountsPage({
  onOpenSuppliers,
  onOpenCustomers,
  onOpenRepairs,
  onOpenInventory,
}: {
  onOpenSuppliers?: (supplierId?: number) => void;
  onOpenCustomers?: (customerId?: number) => void;
  onOpenRepairs?: () => void;
  onOpenInventory?: () => void;
} = {}) {
  const { can } = usePermissions();
  const pageAllowed = can("page.accounts");
  const canBalances = can("tab.accounts.cashbox");
  const canAlerts = can("action.closing.view");
  const canOpenLog = can("tab.accounts.closings_log");
  const [tab, setTab] = useState<TabKey>(() => (peekQuickAction("expense") ? "expenses" : "closing"));
  useEffect(() => {
    clearQuickAction("expense");
  }, []);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [alertCount, setAlertCount] = useState(0);
  const [metaError, setMetaError] = useState("");

  // Balances and alert count are separate permissions. No password prompt drives them.
  const loadMeta = useCallback(async () => {
    if (!pageAllowed || (!canBalances && !canAlerts)) {
      setAccounts([]);
      setAlertCount(0);
      setMetaError("");
      return;
    }
    try {
      const [list, alerts] = await Promise.all([
        canBalances
          ? api<Account[]>("/accounts")
          : Promise.resolve([] as Account[]),
        canAlerts
          ? api<{ count: number }>("/accounts/closings/alerts")
          : Promise.resolve({ count: 0 }),
      ]);
      setAccounts(list);
      setAlertCount(alerts.count);
      setMetaError("");
    } catch (e) {
      setMetaError(errorText(e));
    }
  }, [pageAllowed, canBalances, canAlerts]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const tabs = useVisibleTabs<TabItem>(
    [
      { key: "closing", label: t.tabs.closing, icon: ClipboardCheck },
      { key: "cashbox", label: t.tabs.cashbox, icon: Landmark },
      { key: "expenses", label: t.tabs.expenses, icon: Receipt },
      {
        key: "log",
        label: alertCount > 0 ? `${t.tabs.log} (${alertCount})` : t.tabs.log,
        icon: History,
      },
      { key: "wallets", label: t.tabs.wallets, icon: Wallet },
      { key: "debts", label: "الديون", icon: HandCoins },
      { key: "financial", label: "المركز المالي", icon: PieChart },
    ],
    {
      closing: "tab.accounts.closing",
      cashbox: "tab.accounts.cashbox",
      expenses: "tab.accounts.expenses",
      log: "tab.accounts.closings_log",
      wallets: "tab.accounts.wallets",
      debts: "tab.accounts.debts",
      financial: "view.cost",
    },
  );
  useEffect(() => {
    const first = tabs.at(0);
    if (first && !tabs.some((item) => item.key === tab))
      setTab(first.key as TabKey);
  }, [tabs, tab]);

  function onTab(key: string) {
    if (isTab(key)) setTab(key);
  }

  if (!pageAllowed || tabs.length === 0) {
    return (
      <div>
        <PageHeader icon={Wallet} title={ar.nav.accounts} subtitle={t.subtitle} />
        <Card className="mt-6 py-8 text-center font-semibold text-slate-800">
          {t.noPage}
        </Card>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        icon={Wallet}
        title={ar.nav.accounts}
        subtitle={TAB_SUBTITLES[tab] ?? t.subtitle}
      />
      <div className="mt-6 space-y-6">
        <Tabs tabs={tabs} active={tab} onChange={onTab} />

        {alertCount > 0 && tab !== "log" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <span className="font-semibold">
              <span dir="ltr">{alertCount}</span> {t.alertBanner}
            </span>
            {canOpenLog && (
              <Button variant="ghost" className="h-9" onClick={() => setTab("log")}>
                {t.review}
              </Button>
            )}
          </div>
        )}
        {(canBalances || canAlerts) && metaError && <ErrorBox>{metaError}</ErrorBox>}

        {tab === "closing" ? (
          <ClosingTab onChanged={() => void loadMeta()} />
        ) : tab === "cashbox" ? (
          <CashboxTab
            accounts={accounts}
            onChanged={() => void loadMeta()}
            onOpenSuppliers={onOpenSuppliers}
          />
        ) : tab === "expenses" ? (
          <ExpensesTab accounts={accounts} onChanged={() => void loadMeta()} />
        ) : tab === "wallets" ? (
          <WalletsTab accounts={accounts} onChanged={() => void loadMeta()} />
        ) : tab === "debts" ? (
          <DebtsTab
            onOpenCustomer={onOpenCustomers}
            onOpenSupplier={onOpenSuppliers}
            onOpenRepairs={onOpenRepairs}
          />
        ) : tab === "financial" ? (
          <FinancialPositionTab
            onOpenCashbox={() => setTab("cashbox")}
            onOpenInventory={onOpenInventory}
            onOpenDebts={() => setTab("debts")}
          />
        ) : (
          <ClosingsLogTab onChanged={() => void loadMeta()} />
        )}
      </div>
    </div>
  );
}
