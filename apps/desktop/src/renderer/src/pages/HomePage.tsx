import { ar } from "../lib/ar";
import { Card } from "../components/ui";
import { PageHeader } from "../components/PageHeader";
import {
  BarChart3,
  ClipboardList,
  CreditCard,
  Settings,
  UserCircle,
  Users,
  Wrench,
} from "lucide-react";
import type { PageKey } from "../components/Shell";
import { useToast } from "../components/Toast";

export function HomePage({
  page,
  shopName,
}: {
  page: PageKey;
  shopName: string;
}) {
  const toast = useToast();
  const icons = {
    dashboard: BarChart3,
    suppliers: ClipboardList,
    customers: Users,
    repairs: Wrench,
    stocktake: CreditCard,
    accounts: CreditCard,
    employees: Users,
    reports: BarChart3,
    settings: Settings,
    account: UserCircle,
    purchases: CreditCard,
    sales: CreditCard,
    inventory: BarChart3,
  } as const;
  const Icon = icons[page];
  return (
    <div>
      <PageHeader
        icon={Icon}
        title={ar.nav[page]}
        subtitle={
          page === "suppliers"
            ? "إدارة الموردين"
            : page === "customers"
              ? "إدارة العملاء وباقيهم"
              : undefined
        }
      />
      <Card>
        {page === "settings" ? (
          <div className="space-y-5">
            <h2 className="text-lg font-bold">إعدادات أصوات الإشعارات</h2>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={toast.sound.enabled}
                onChange={(e) =>
                  toast.setSound({ ...toast.sound, enabled: e.target.checked })
                }
              />
              تفعيل أصوات الإشعارات
            </label>
            <label className="block max-w-sm text-sm font-semibold">
              مستوى الصوت
              <input
                className="mt-2 w-full accent-brand"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={toast.sound.volume}
                onChange={(e) =>
                  toast.setSound({
                    ...toast.sound,
                    volume: Number(e.target.value),
                  })
                }
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                className="rounded-xl border px-3 py-2 text-sm"
                onClick={() => toast.testSound("success")}
              >
                تجربة النجاح
              </button>
              <button
                className="rounded-xl border px-3 py-2 text-sm"
                onClick={() => toast.testSound("warning")}
              >
                تجربة التحذير
              </button>
              <button
                className="rounded-xl border px-3 py-2 text-sm"
                onClick={() => toast.testSound("error")}
              >
                تجربة الخطأ
              </button>
            </div>
          </div>
        ) : (
          <p className="text-lg">
            {page === "dashboard"
              ? `مرحباً${shopName ? " في " + shopName : ""} 👋`
              : ar.common.soon}
          </p>
        )}
      </Card>
    </div>
  );
}
