import { useCallback, useEffect, useState } from "react";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { consumeOpenRepair, consumeRepairIntake, onRepairIntakeRequest } from "../repairs/intent";
import { defaultRepairTab } from "../repairs/logic";
import { IntakeForm } from "../repairs/IntakeForm";
import { RepairDetails } from "../repairs/RepairDetails";
import { RepairList } from "../repairs/RepairList";
import { TechnicianWorkList } from "../repairs/TechnicianWorkList";
import { usePermissions } from "../state/PermissionsProvider";

type Mode =
  | { kind: "list" }
  | { kind: "intake" }
  | { kind: "detail"; id: number; deposit: boolean; deliver?: boolean; fresh?: boolean };

/** Tab and search live here so «رجوع» returns to the same list (reloaded). */
export function RepairsScreen() {
  const { can } = usePermissions();
  const [tab, setTab] = useState(() => defaultRepairTab(can));
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<Mode>(() => {
    const openId = consumeOpenRepair();
    if (openId) return { kind: "detail", id: openId, deposit: false };
    return consumeRepairIntake() && can("action.repair.intake") ? { kind: "intake" } : { kind: "list" };
  });
  const safeTab = tab === "work" && !can("action.repair.work") ? defaultRepairTab(can) : tab;
  const back = useCallback(() => setMode({ kind: "list" }), []);
  // Intake form and ticket details are full-screen: no bottom bar, no "+".
  useHideTabBar(mode.kind !== "list");

  useEffect(
    () =>
      onRepairIntakeRequest(() => {
        const openId = consumeOpenRepair();
        if (openId) {
          setMode({ kind: "detail", id: openId, deposit: false });
          return;
        }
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
            fresh: true,
          })
        }
      />
    );
  }
  if (mode.kind === "detail")
    return (
      <RepairDetails
        id={mode.id}
        initialDeposit={mode.deposit}
        initialDeliver={mode.deliver === true}
        justCreated={mode.fresh === true}
        onBack={back}
      />
    );
  if (safeTab === "work") {
    return (
      <TechnicianWorkList
        tab={safeTab}
        search={search}
        onTabChange={setTab}
        onSearchChange={setSearch}
        onOpen={(id) => setMode({ kind: "detail", id, deposit: false })}
      />
    );
  }
  return (
    <RepairList
      tab={safeTab}
      search={search}
      onTabChange={setTab}
      onSearchChange={setSearch}
      onOpen={(id, intent) => setMode({ kind: "detail", id, deposit: false, deliver: intent === "deliver" })}
    />
  );
}
