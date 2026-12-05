import { useEffect, useMemo, useRef, useState } from "react";
import {
  UserCircle,
  Printer,
  Save,
  Settings as SettingsIcon,
  Shield,
  Store,
} from "lucide-react";
import { api, apiBlob, apiMultipart, ApiRequestError } from "../lib/api";
import { usePermissions, useVisibleTabs } from "../lib/usePermissions";
import { useToast } from "../components/Toast";
import { Button, Card } from "../components/ui";
import { PageHeader } from "../components/PageHeader";
import { Tabs, type TabItem } from "../components/Tabs";
import { ShopTab } from "./settings/ShopTab";
import { PrintingTab } from "./settings/PrintingTab";
import { AccountTab } from "./settings/AccountTab";
import { SecurityTab } from "./settings/SecurityTab";
import { KEYS, PRINTING_KEYS, SHOP_KEYS, type Values } from "./settings/shared";

const errorText = (e: unknown, fallback: string) => (e instanceof ApiRequestError ? e.messageAr : fallback);

const TAB_KEYS = ["shop", "printing", "account", "security"] as const;
type TabKey = (typeof TAB_KEYS)[number];
const isTab = (k: string): k is TabKey => (TAB_KEYS as readonly string[]).includes(k);

function tabFromUrl(): TabKey {
  // Persist active tab in the URL (no router in app); read on mount.
  const hash = window.location.hash.replace(/^#/, "");
  const m = /(?:^|[?&])tab=([^&]+)/.exec(hash);
  const v = m?.[1] ? decodeURIComponent(m[1]) : "";
  return isTab(v) ? v : "shop";
}

export function SettingsPage() {
  const { can } = usePermissions();
  const canSave = can("action.settings.manage");
  const canLogo = can("action.settings.logo");
  const toast = useToast();
  const [saved, setSaved] = useState<Values | null>(null);
  const [form, setForm] = useState<Values>({});
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [logoPath, setLogoPath] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoRev, setLogoRev] = useState(0);
  const [securityMinutes, setSecurityMinutes] = useState("10");
  const [securityEnforced, setSecurityEnforced] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<TabKey>(() => tabFromUrl());

  // Hooks must run in the same order on every render, including loading/error states.
  const shopDirty = SHOP_KEYS.some((k) => Boolean(saved && form[k] !== saved[k]));
  const printingDirty = PRINTING_KEYS.some((k) => Boolean(saved && form[k] !== saved[k]));
  const tabs = useVisibleTabs<TabItem>(
    [
      { key: "shop", label: shopDirty ? "بيانات المحل •" : "بيانات المحل", icon: Store },
      { key: "printing", label: printingDirty ? "الطباعة •" : "الطباعة", icon: Printer },
      { key: "account", label: "حسابي", icon: UserCircle },
      { key: "security", label: "الأمان", icon: Shield },
    ],
    {
      shop: "tab.settings.shop",
      printing: "tab.settings.printing",
      account: "tab.settings.account",
      security: "action.security.manage",
    },
  );

  const activeTab = tabs.some((item) => item.key === tab)
    ? tab
    : (tabs[0]?.key ?? "shop");

  function onTab(key: string) {
    if (!isTab(key) || !tabs.some((item) => item.key === key)) return;
    setTab(key);
    // persist in URL without navigating
    const url = `${window.location.pathname}${window.location.search}#tab=${encodeURIComponent(key)}`;
    window.history.replaceState(null, "", url);
  }

  // Preview: fetched with auth headers, so it must be a blob URL (not a plain <img src>).
  useEffect(() => {
    let revoked = false;
    let url: string | null = null;
    if (!logoPath) {
      setLogoUrl(null);
      return;
    }
    apiBlob("/settings/logo")
      .then((blob) => {
        if (revoked) return;
        url = URL.createObjectURL(blob);
        setLogoUrl(url);
      })
      .catch(() => setLogoUrl(null));
    return () => {
      revoked = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [logoPath]);

  async function uploadLogo(file: File) {
    if (logoBusy || !canLogo) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      toast.toast({ kind: "error", title: "نوع الملف غير مدعوم", message: "اختر صورة PNG أو JPG أو WebP", persistent: true });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.toast({ kind: "error", title: "الصورة كبيرة", message: "الحد الأقصى 5 ميجابايت", persistent: true });
      return;
    }
    setLogoBusy(true);
    try {
      const r = await apiMultipart<{ logo_path: string }>("/settings/logo", file);
      setLogoPath(r.logo_path);
      setLogoRev((n) => n + 1);
      toast.toast({ kind: "success", title: "تم حفظ الشعار", message: "" });
    } catch (e) {
      toast.toast({ kind: "error", title: "تعذر حفظ الشعار", message: errorText(e, "حدث خطأ"), persistent: true });
    } finally {
      setLogoBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function removeLogo() {
    if (logoBusy || !canLogo || !window.confirm("حذف الشعار من الإيصال؟")) return;
    setLogoBusy(true);
    try {
      await api("/settings/logo", { method: "DELETE" });
      setLogoPath("");
      setLogoRev((n) => n + 1);
      toast.toast({ kind: "success", title: "تم حذف الشعار", message: "" });
    } catch (e) {
      toast.toast({ kind: "error", title: "تعذر حذف الشعار", message: errorText(e, "حدث خطأ"), persistent: true });
    } finally {
      setLogoBusy(false);
    }
  }

  async function load() {
    setLoadError("");
    try {
      const s = await api<Values & { logo_path?: string }>("/settings");
      const values = Object.fromEntries(KEYS.map((k) => [k, s[k] ?? ""]));
      setSaved(values);
      setForm(values);
      setLogoPath(s.logo_path ?? "");
      setSecurityMinutes(String(s.auto_lock_minutes ?? "10"));
      setSecurityEnforced(s.auth_enforced === "1");
    } catch (e) {
      setLoadError(errorText(e, "تعذر تحميل الإعدادات"));
    }
  }
  useEffect(() => {
    void load();
  }, []);

  const changes = useMemo(
    () =>
      saved
        ? Object.fromEntries(KEYS.filter((k) => form[k] !== saved[k]).map((k) => [k, form[k] ?? ""]))
        : {},
    [form, saved],
  );
  const dirty = Object.keys(changes).length > 0;
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function save() {
    if (!dirty || saving || !canSave) return;
    setSaving(true);
    try {
      await api("/settings", { method: "PUT", body: changes });
      setSaved({ ...form });
      toast.toast({ kind: "success", title: "تم حفظ الإعدادات", message: "" });
    } catch (e) {
      toast.toast({ kind: "error", title: "تعذر حفظ الإعدادات", message: errorText(e, "حدث خطأ"), persistent: true });
    } finally {
      setSaving(false);
    }
  }

  if (!can("page.settings") || tabs.length === 0)
    return (
      <Card className="p-6 text-center text-slate-600">
        لا تملك صلاحية عرض الإعدادات.
      </Card>
    );

  if (loadError)
    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 p-4">{loadError}</div>
        <Button onClick={() => void load()}>إعادة المحاولة</Button>
      </div>
    );
  if (!saved) return <div className="py-8 text-center text-slate-500">جاري التحميل…</div>;

  return (
    <div className="space-y-4">
      <PageHeader
        icon={SettingsIcon}
        title="الإعدادات"
        subtitle="بيانات المحل على الفاتورة وإعدادات الطباعة"
        action={activeTab === "security" || activeTab === "account" || !canSave ? undefined : (
          <Button variant="primary" disabled={!dirty || saving} onClick={() => void save()}>
            <Save className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
            {saving ? "جاري الحفظ…" : "حفظ التغييرات"}
          </Button>
        )}
      />

      <Tabs tabs={tabs} active={activeTab} onChange={onTab} />

      {activeTab === "shop" && (
        <ShopTab
          values={form}
          set={set}
          canLogo={canLogo}
          logo={{
            url: logoUrl,
            path: logoPath,
            busy: logoBusy,
            onPick: () => fileRef.current?.click(),
            onRemove: () => void removeLogo(),
            fileInput: fileRef,
            onFile: (f) => void uploadLogo(f),
            rev: logoRev,
          }}
        />
      )}
      {activeTab === "printing" && <PrintingTab values={form} set={set} dirty={dirty} logoRev={logoRev} />}
      {activeTab === "account" && <AccountTab />}
      {activeTab === "security" && (
        <SecurityTab
          minutes={securityMinutes}
          enforced={securityEnforced}
          onSaved={(value) => setSecurityMinutes(value)}
          onEnforcementChanged={setSecurityEnforced}
        />
      )}
    </div>
  );
}
