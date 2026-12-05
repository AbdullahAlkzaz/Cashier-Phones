import { LockKeyhole, UserCircle } from "lucide-react";
import { SectionCard } from "../../components/SectionCard";
import { Button } from "../../components/ui";
import { useOptionalAuth } from "../../lib/useAuth";
import { OwnerPinCard } from "./OwnerPinCard";
import {
  PERMISSION_GROUPS,
  permissionLabel,
  roleLabel,
} from "../../lib/permissionLabels";
import { useOptionalOwner } from "../../lib/useOwner";
import { usePermissions } from "../../lib/usePermissions";

function Badge({ tone, children }: { tone: "green" | "slate" | "blue"; children: string }) {
  const cls = {
    green: "bg-emerald-50 text-emerald-700",
    slate: "bg-slate-100 text-slate-600",
    blue: "bg-brand/10 text-brand",
  }[tone];
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{children}</span>;
}

export function AccountTab() {
  const { enforced, isOwner, permissions, can } = usePermissions();
  const owner = useOptionalOwner();
  const auth = useOptionalAuth();
  const me = auth?.me ?? null;
  const lockMinutes = me?.auto_lock_minutes ?? null;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <SectionCard
        icon={UserCircle}
        title="حسابي"
        helper="بيانات المستخدم الحالي والجهاز."
      >
        {me?.user && (
          <div className="flex items-center gap-3">
            <span
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-brand/10 text-lg font-bold text-brand"
              aria-hidden="true"
            >
              {me.user.name.trim().replace(/^ال(?=.)/, "").charAt(0)}
            </span>
            <p className="min-w-0 truncate text-base font-bold text-slate-900">{me.user.name}</p>
          </div>
        )}
        {enforced ? (
          <>
            <p className="flex items-center gap-2 text-sm text-slate-700">
              الدور:
              {isOwner ? <Badge tone="blue">مالك</Badge> : <Badge tone="slate">{roleLabel(me?.user?.role)}</Badge>}
            </p>
            {isOwner ? (
              <p className="text-xs text-slate-500">المالك يملك كل الصلاحيات.</p>
            ) : (
              <>
                <p className="text-sm text-slate-700">عدد الصلاحيات الممنوحة لك: {permissions.length}</p>
                {permissions.length > 0 && (
                  <details className="rounded-xl border border-slate-200 p-3 text-sm">
                    <summary className="cursor-pointer font-semibold text-slate-700">عرض الصلاحيات</summary>
                    <div className="mt-3 space-y-3">
                      {PERMISSION_GROUPS.map((group) => {
                        const keys = permissions.filter(group.match);
                        if (keys.length === 0) return null;
                        return (
                          <div key={group.title}>
                            <p className="mb-1 text-xs font-bold text-slate-500">{group.title}</p>
                            <ul className="flex flex-wrap gap-1.5">
                              {keys.map((key) => (
                                <li key={key} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-700">
                                  {permissionLabel(key)}
                                </li>
                              ))}
                            </ul>
                          </div>
                        );
                      })}
                    </div>
                  </details>
                )}
              </>
            )}
          </>
        ) : (
          <p className="text-sm leading-7 text-slate-600">
            نظام الصلاحيات غير مفعّل حاليًا، فكل الأجهزة تعمل بصلاحية كاملة. يمكن تفعيله من تاب «الأمان».
          </p>
        )}
        {me?.device && <p className="text-sm text-slate-700">الجهاز: {me.device.name}</p>}
        {lockMinutes !== null && (
          <p className="text-sm text-slate-700">
            القفل التلقائي: {lockMinutes > 0 ? `${lockMinutes} دقيقة` : "بدون قفل"}
          </p>
        )}
        {enforced && !isOwner && (
          <p className="text-xs leading-6 text-slate-500">
            لتغيير PIN الخاص بك اطلب من المالك إعادة تعيينه من صفحة الموظفين.
          </p>
        )}
        {auth && me?.user && (
          <div className="flex flex-wrap gap-2 pt-2">
            <Button variant="ghost" onClick={() => void auth.lock()}>
              قفل الجلسة
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (window.confirm("تسجيل الخروج من هذا الجهاز؟")) void auth.logout();
              }}
            >
              تسجيل الخروج
            </Button>
          </div>
        )}
      </SectionCard>

      <div className="space-y-4">
      {owner && isOwner && (
        <SectionCard
          icon={LockKeyhole}
          title="صلاحية المالك"
          helper="تُفتح بكلمة سر المالك، وتلزم لتعديل الإعدادات الحساسة."
        >
          <p className="flex items-center gap-2 text-sm text-slate-700">
            الحالة:
            {owner.active ? <Badge tone="green">مفتوحة</Badge> : <Badge tone="slate">مغلقة</Badge>}
          </p>
          {owner.active ? (
            <Button variant="ghost" onClick={() => owner.close()}>
              إغلاق صلاحية المالك
            </Button>
          ) : (
            <Button variant="primary" onClick={() => void owner.request()}>
              فتح صلاحية المالك
            </Button>
          )}
        </SectionCard>
      )}
      {owner && can("action.security.manage") && <OwnerPinCard />}
      </div>
    </div>
  );
}
