import { useCallback, useEffect, useState } from "react";
import { ClipboardCheck, History, Lock, Receipt, Wallet } from "lucide-react";
import { api } from "../lib/api";
import { ar } from "../lib/ar";
import { useVisibleTabs } from "../lib/usePermissions";
import { useOwner } from "../lib/useOwner";
import { PageHeader } from "../components/PageHeader";
import { Tabs, type TabItem } from "../components/Tabs";
import { Button, Card } from "../components/ui";
import { ClosingTab } from "./accounts/ClosingTab";
import { CashboxTab } from "./accounts/CashboxTab";
import { ExpensesTab } from "./accounts/ExpensesTab";
import { ClosingsLogTab } from "./accounts/ClosingsLogTab";
import { WalletsTab } from "./accounts/WalletsTab";
import { ErrorBox, errorText, type Account } from "./accounts/shared";

const t = ar.accounts;
const TAB_KEYS = ["closing", "cashbox", "expenses", "log", "wallets"] as const;
type TabKey = (typeof TAB_KEYS)[number];
const isTab = (key: string): key is TabKey =>
  (TAB_KEYS as readonly string[]).includes(key);

export function AccountsPage({
  onOpenSuppliers,
}: {
  onOpenSuppliers?: (supplierId?: number) => void;
} = {}) {
  const owner = useOwner();
  const [tab, setTab] = useState<TabKey>("closing");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [alertCount, setAlertCount] = useState(0);
  const [metaError, setMetaError] = useState("");

  // Balances + unreviewed-closing count: owner only, refreshed after every change.
  const loadMeta = useCallback(async () => {
    if (!owner.active) {
      setAccounts([]);
      setAlertCount(0);
      setMetaError("");
      return;
    }
    try {
      const [list, alerts] = await Promise.all([
        api<Account[]>("/accounts"),
        api<{ count: number }>("/accounts/closings/alerts"),
      ]);
      setAccounts(list);
      setAlertCount(alerts.count);
      setMetaError("");
    } catch (e) {
      setMetaError(errorText(e));
    }
  }, [owner.active]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const tabs = useVisibleTabs<TabItem>(
    [
      { key: "closing", label: t.tabs.closing, icon: ClipboardCheck },
      { key: "cashbox", label: t.tabs.cashbox, icon: Wallet },
      { key: "expenses", label: t.tabs.expenses, icon: Receipt },
      {
        key: "log",
        label: alertCount > 0 ? `${t.tabs.log} (${alertCount})` : t.tabs.log,
        icon: History,
      },
      { key: "wallets", label: t.tabs.wallets, icon: Wallet },
    ],
    {
      closing: "tab.accounts.closing",
      cashbox: "tab.accounts.cashbox",
      expenses: "tab.accounts.expenses",
      log: "tab.accounts.closings_log",
      wallets: "tab.accounts.wallets",
    },
  );
  useEffect(() => {
    const first = tabs.at(0);
    if (first && !tabs.some((item) => item.key === tab))
      setTab(first.key as TabKey);
  }, [tabs, tab]);

  function onTab(key: string) {
    if (!isTab(key)) return;
    setTab(key);
    if (key !== "closing" && !owner.active) void owner.request();
  }

  const locked = tab !== "closing" && !owner.active;

  return (
    <div>
      <PageHeader icon={Wallet} title={ar.nav.accounts} subtitle={t.subtitle} />
      <div className="mt-6 space-y-6">
        <Tabs tabs={tabs} active={tab} onChange={onTab} />

        {owner.active && alertCount > 0 && tab !== "log" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <span className="font-semibold">
              <span dir="ltr">{alertCount}</span> {t.alertBanner}
            </span>
            <Button
              variant="ghost"
              className="h-9"
              onClick={() => setTab("log")}
            >
              {t.review}
            </Button>
          </div>
        )}
        {owner.active && metaError && <ErrorBox>{metaError}</ErrorBox>}

        {locked ? (
          <Card>
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <Lock className="h-8 w-8 text-slate-400" aria-hidden="true" />
              <p className="font-semibold text-slate-800">{t.locked.title}</p>
              <Button onClick={() => void owner.request()}>
                {t.locked.action}
              </Button>
            </div>
          </Card>
        ) : tab === "closing" ? (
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
        ) : (
          <ClosingsLogTab onChanged={() => void loadMeta()} />
        )}
      </div>
    </div>
  );
}
