import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { classifyPrintError } from "../sales/receiptPrint";
import {
  IDLE_PRINT_STATE,
  claimRepairAutoPrint,
  releaseRepairAutoPrint,
  type RepairPrintKind,
  type RepairPrintState,
} from "./repairPrint";

export interface RepairPrinter {
  states: Record<RepairPrintKind, RepairPrintState>;
  /** Manual print (also the reprint). Ignored while the same kind is still printing. */
  print: (kind: RepairPrintKind) => Promise<void>;
  /** Automatic print: once per ticket and kind for the whole session, and only with permission. */
  autoPrint: (kind: RepairPrintKind) => void;
  /** Same, but allowed once more for this ticket: the delivery receipt after the intake one. */
  autoPrintAgain: (kind: RepairPrintKind) => void;
}

/** Prints a ticket's receipt and sticker through the server. A print failure never touches the ticket. */
export function useRepairPrint(ticketId: number, canPrint: boolean): RepairPrinter {
  const [states, setStates] = useState<Record<RepairPrintKind, RepairPrintState>>({
    receipt: IDLE_PRINT_STATE,
    sticker: IDLE_PRINT_STATE,
  });
  const busy = useRef<Record<RepairPrintKind, boolean>>({ receipt: false, sticker: false });
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const print = useCallback(
    async (kind: RepairPrintKind) => {
      if (busy.current[kind]) return;
      busy.current[kind] = true;
      const update = (next: RepairPrintState) => {
        if (alive.current) setStates((current) => ({ ...current, [kind]: next }));
      };
      update({ status: "printing", message: null });
      try {
        if (kind === "receipt") await api.printRepair(ticketId);
        else await api.printRepairSticker(ticketId);
        update({ status: "sent", message: null });
      } catch (error) {
        const outcome = classifyPrintError(error);
        update({ status: outcome.status, message: outcome.message });
      } finally {
        busy.current[kind] = false;
      }
    },
    [ticketId],
  );

  const autoPrint = useCallback(
    (kind: RepairPrintKind) => {
      if (!canPrint) return;
      if (claimRepairAutoPrint(ticketId, kind)) void print(kind);
    },
    [canPrint, ticketId, print],
  );

  const autoPrintAgain = useCallback(
    (kind: RepairPrintKind) => {
      if (!canPrint) return;
      releaseRepairAutoPrint(ticketId, kind);
      if (claimRepairAutoPrint(ticketId, kind)) void print(kind);
    },
    [canPrint, ticketId, print],
  );

  return { states, print, autoPrint, autoPrintAgain };
}
