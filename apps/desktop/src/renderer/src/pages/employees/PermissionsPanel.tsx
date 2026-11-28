import { useEffect, useState } from "react";
import { ArrowRight, CheckCheck, Save } from "lucide-react";
import { api, ApiRequestError } from "../../lib/api";
import { useOwner } from "../../lib/useOwner";
import { useToast } from "../../components/Toast";
import { Button, IconButton } from "../../components/ui";
import {
  groupChildren,
  permissionLabel,
  PERMISSION_GROUPS,
  visiblePermissions,
} from "./permissionTree";

interface Catalog {
  permissions: string[];
}

const errorText = (e: unknown, fallback: string) =>
  e instanceof ApiRequestError ? e.messageAr : fallback;

export function PermissionsPanel({
  user,
  onBack,
}: {
  user: { id: number; name: string; role: string };
  onBack: () => void;
}) {
  const owner = useOwner();
  const toast = useToast();
  const [selected, setSelected] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [given, tree] = await Promise.all([
        owner.run(() =>
          api<{ permissions: string[] }>(`/users/${user.id}/permissions`),
        ),
        owner.run(() => api<Catalog>("/permissions/catalog")),
      ]);
      const allowed = visiblePermissions(tree.permissions ?? []);
      setCatalog(allowed);
      setSelected((given.permissions ?? []).filter((name) => allowed.includes(name)));
    } catch (e) {
      setError(errorText(e, "تعذر تحميل الصلاحيات"));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);

  function toggle(name: string, checked: boolean) {
    setSelected((current) =>
      checked
        ? [...new Set([...current, name])]
        : current.filter((value) => value !== name),
    );
  }

  function togglePage(page: string, tabs: string[], checked: boolean) {
    setSelected((current) => {
      const names = [page, ...tabs];
      return checked
        ? [...new Set([...current, ...names])]
        : current.filter((value) => !names.includes(value));
    });
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      await owner.run(() =>
        api(`/users/${user.id}/permissions`, {
          method: "PUT",
          body: { permissions: selected },
        }),
      );
      toast.toast({ kind: "success", title: "تم حفظ الصلاحيات", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذر حفظ الصلاحيات",
        message: errorText(e, "حدث خطأ"),
        persistent: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function applyTemplate() {
    if (busy || !window.confirm(`تطبيق قالب الدور الحالي على ${user.name}؟`)) return;
    setBusy(true);
    try {
      await owner.run(() =>
        api(`/users/${user.id}/apply-template`, { method: "POST" }),
      );
      await load();
      toast.toast({ kind: "success", title: "تم تطبيق القالب", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذر تطبيق القالب",
        message: errorText(e, "حدث خطأ"),
        persistent: true,
      });
    } finally {
      setBusy(false);
    }
  }

  const shown = new Set(catalog);
  const groups = PERMISSION_GROUPS.map((group) => ({
    ...group,
    children: groupChildren(group).filter((name) => shown.has(name)),
  })).filter((group) => shown.has(group.page));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <IconButton
          icon={ArrowRight}
          label="العودة للموظفين"
          onClick={onBack}
        />
        <div className="font-bold text-lg">صلاحيات {user.name}</div>
      </div>
      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">
          {error}
          <Button className="mr-3" onClick={() => void load()}>إعادة المحاولة</Button>
        </div>
      )}
      {loading ? (
        <div className="py-8 text-center text-slate-500">جاري التحميل…</div>
      ) : (
        <div className="space-y-3">
          {groups.map((group) => (
            <div key={group.page} className="rounded-xl border border-slate-200 bg-white p-4">
              <label className="flex items-center gap-2 font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={selected.includes(group.page)}
                  onChange={(event) =>
                    togglePage(group.page, group.tabs, event.target.checked)
                  }
                />
                {permissionLabel(group.page)}
              </label>
              {group.children.length > 0 && (
                <div className="mt-3 grid gap-2 pr-6 md:grid-cols-2">
                  {group.children.map((name) => (
                    <label key={name} className="flex items-center gap-2 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        checked={selected.includes(name)}
                        onChange={(event) => toggle(name, event.target.checked)}
                      />
                      {permissionLabel(name)}
                    </label>
                  ))}
                </div>
              )}
            </div>
          ))}
          <div className="flex flex-wrap gap-3">
            <Button variant="success" disabled={busy} onClick={() => void save()}>
              <Save className="ml-2 inline h-4 w-4" aria-hidden="true" />
              {busy ? "جاري الحفظ…" : "حفظ الصلاحيات"}
            </Button>
            <Button disabled={busy} onClick={() => void applyTemplate()}>
              <CheckCheck className="ml-2 inline h-4 w-4" aria-hidden="true" />
              تطبيق القالب
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
