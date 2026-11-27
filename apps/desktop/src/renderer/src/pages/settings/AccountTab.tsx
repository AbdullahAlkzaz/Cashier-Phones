import { SectionCard } from "../../components/SectionCard";
import { UserCircle } from "lucide-react";

/** Placeholder only. No API, no state. */
export function AccountTab() {
  return (
    <SectionCard icon={UserCircle} title="حسابي" helper="قريباً">
      <p className="text-slate-500">قريباً</p>
    </SectionCard>
  );
}
