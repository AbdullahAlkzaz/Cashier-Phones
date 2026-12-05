import { UserCircle } from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { AccountTab } from "./settings/AccountTab";

/** Every signed-in user (staff) reaches their own account here; no settings permission needed. */
export function AccountPage() {
  return (
    <div className="space-y-4">
      <PageHeader icon={UserCircle} title="حسابي" subtitle="بياناتك وصلاحياتك على هذا الجهاز" />
      <AccountTab />
    </div>
  );
}
