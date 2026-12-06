import { useCallback, useEffect, useState } from "react";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { consumeRepairIntake, onRepairIntakeRequest } from "../repairs/intent";
import { defaultRepairTab } from "../repairs/logic";
import { IntakeForm } from "../repairs/IntakeForm";
import { RepairDetails } from "../repairs/RepairDetails";
import { RepairList } from "../repairs/RepairList";
import { usePermissions } from "../state/PermissionsProvider";

type Mode =
  | { kind: "list" }
  | { kind: "intake" }
  | { kind: "detail"; id: number; deposit: boolean };

/** Tab and search live here so «رجوع» returns to the same list (reloaded). */
export function RepairsScreen() {
  const { can } = usePermissions();
  const [tab, setTab] = useState(() => defaultRepairTab(can));
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<Mode>(() =>
    consumeRepairIntake() && can("action.repair.intake") ? { kind: "intake" } : { kind: "list" },
  );
  const back = useCallback(() => setMode({ kind: "list" }), []);
  // Intake form and ticket details are full-screen: no bottom bar, no "+".
  useHideTabBar(mode.kind !== "list");

  useEffect(
    () =>
      onRepairIntakeRequest(() => {
        if (consumeRepairIntake() && can("action.repair.intake")) setMode({ kind: "intake" });
      }),
    [can],
  );

  if (mode.kind === "intake") {
    return (
      <IntakeForm
        onCancel={back}
        onCreated={(created) =>
          setMode({
            kind: "detail",
            id: created.id,
            deposit: can("action.repair.collectPayment"),
          })
        }
      />
    );
  }
  if (mode.kind === "detail")
    return <RepairDetails id={mode.id} initialDeposit={mode.deposit} onBack={back} />;
  return (
    <RepairList
      tab={tab}
      search={search}
      onTabChange={setTab}
      onSearchChange={setSearch}
      onOpen={(id) => setMode({ kind: "detail", id, deposit: false })}
    />
  );
}
