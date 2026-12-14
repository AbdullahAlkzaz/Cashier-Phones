import type { RepairStatus } from "../repositories/repairsRepository.js";

export type RepairViewer = {
  isOwner: boolean;
  userId: number | null;
  can: (permission: string) => boolean;
};

export type RepairActionTicket = {
  status: RepairStatus;
  technician_id?: number | null;
  has_pending_price_request?: boolean;
};

export type RepairActions = {
  start: boolean;
  finish: boolean;
  add_part: boolean;
  edit: boolean;
  price_change: boolean;
  deliver: boolean;
  deposit: boolean;
  reassign: boolean;
};

function assignedToOther(ticket: RepairActionTicket, viewer: RepairViewer): boolean {
  if (viewer.isOwner) return false;
  const techId = ticket.technician_id ?? null;
  if (techId === null) return false;
  if (viewer.userId === null) return false;
  return techId !== viewer.userId;
}

const OPEN: readonly RepairStatus[] = ["received", "in_progress", "ready"];

export function repairActions(ticket: RepairActionTicket, viewer: RepairViewer): RepairActions {
  const other = assignedToOther(ticket, viewer);
  const open = (OPEN as readonly string[]).includes(ticket.status);
  const canStart = ticket.status === "received" && !other && viewer.can("action.repair.status");
  const canFinish = ticket.status === "in_progress" && !ticket.has_pending_price_request && !other && viewer.can("action.repair.status");
  const canAddPart = open && ticket.status !== "ready" && !other && viewer.can("action.repair.addPart");
  const canEdit = open && !other && viewer.can("action.repair.work");
  const canPriceChange = open && !other && viewer.can("action.repair.requestPrice");
  const canDeliver = ticket.status === "ready" && !ticket.has_pending_price_request && viewer.can("action.repair.deliver");
  const canDeposit = open && viewer.can("action.repair.collectPayment");
  // No reassign endpoint/permission exists; exposed for UI contract only.
  const canReassign = false;
  return {
    start: canStart,
    finish: canFinish,
    add_part: canAddPart,
    edit: canEdit,
    price_change: canPriceChange,
    deliver: canDeliver,
    deposit: canDeposit,
    reassign: canReassign,
  };
}

export function canRepairAction(
  ticket: RepairActionTicket,
  viewer: RepairViewer,
  action: keyof RepairActions,
): boolean {
  return repairActions(ticket, viewer)[action];
}


export const ALLOW_ALL_REPAIR_VIEWER: RepairViewer = {
  isOwner: true,
  userId: null,
  can: () => true,
};
