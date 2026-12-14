import { clearQuickAction, peekQuickAction } from "../lib/quickActions";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Plus, Wrench } from "lucide-react";
import { api } from "../lib/api";
import { usePermissions, useVisibleTabs } from "../lib/usePermissions";
import { Button, Card, Modal } from "../components/ui";
import { PageHeader } from "../components/PageHeader";
import { useToast } from "../components/Toast";
import { DepositForm } from "./repairs/DepositForm";
import { TicketForm } from "./repairs/IntakeForm";
import { RepairList } from "./repairs/RepairList";
import { TicketDetail } from "./repairs/TicketDetail";
import {
  REPAIR_TABS,
  TAB_RULES,
  errorText,
  type Detail,
  type Paged,
  type Panel,
  type RepairStats,
  type Row,
} from "./repairs/shared";

export { TicketForm } from "./repairs/IntakeForm";
export type { FormValues } from "./repairs/IntakeForm";
export { DepositForm } from "./repairs/DepositForm";
export { DeliverForm } from "./repairs/DeliverForm";
export { PriceRequestForm, priceRequestDecisionPath } from "./repairs/PriceRequestForm";
export { AddPart } from "./repairs/AddPart";
export { RepairList } from "./repairs/RepairList";
export { AccountCard } from "./repairs/AccountCard";
export { StatusBadge, TicketProgress } from "./repairs/components";

/** Repairs page: list, intake, and ticket details. Business rules live in the server. */
export function RepairsPage({
  focusTicketId = null,
  onFocusUsed,
}: {
  /** Ticket chosen in the global search: open it. */
  focusTicketId?: number | null;
  onFocusUsed?: () => void;
} = {}) {
  const toast = useToast();
  const { can, isOwner } = usePermissions();
  const canView = can("page.repairs");
  const canDeliver = can("action.repair.deliver");
  const canStart = can("action.repair.status");
  const canSeeMoney =
    isOwner ||
    can("action.repair.collectPayment") ||
    canDeliver ||
    can("action.repair.decidePrice") ||
    can("action.repair.cancel");
  const tabs = useVisibleTabs(REPAIR_TABS, TAB_RULES);
  const [mode, setMode] = useState<"list" | "create">(() => (peekQuickAction("repair") ? "create" : "list"));
  useEffect(() => {
    clearQuickAction("repair");
  }, []);
  const [status, setStatus] = useState(() =>
    !can("action.repair.deliver") && can("action.repair.work") ? "work" : "ready",
  );
  const [intakeDirty, setIntakeDirty] = useState(false);
  const [readyCount, setReadyCount] = useState<number | null>(null);
  const [stats, setStats] = useState<RepairStats | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<Row> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [listVersion, setListVersion] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);
  const [openPanel, setOpenPanel] = useState<Panel>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [startingId, setStartingId] = useState<number | null>(null);
  const [depositTicketId, setDepositTicketId] = useState<number | null>(null);
  useEffect(() => {
    if (focusTicketId == null) return;
    setMode("list");
    setOpenPanel(null);
    setError("");
    setOpenId(focusTicketId);
    onFocusUsed?.();
  }, [focusTicketId]);

  useEffect(() => {
    if (!canDeliver) {
      setReadyCount(null);
      return;
    }
    let cancelled = false;
    api<{ total: number }>("/repairs?status=ready&page=1&page_size=1")
      .then((result) => {
        if (!cancelled) setReadyCount(result.total);
      })
      .catch(() => {
        if (!cancelled) setReadyCount(null);
      });
    return () => {
      cancelled = true;
    };
  }, [canDeliver, listVersion]);

  useEffect(() => {
    if (mode !== "list" || openId !== null) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      const q = new URLSearchParams({
        page: String(page),
        page_size: "10",
        search,
        status,
      });
      api<Paged<Row>>(`/repairs?${q}`)
        .then((result) => {
          if (!cancelled) setData(result);
        })
        .catch((e) => {
          if (!cancelled) setError(errorText(e, "تعذر تحميل تذاكر الصيانة"));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, openId, page, search, status, listVersion]);

  // Totals for the cards: same tab and search as the list, computed on the server.
  useEffect(() => {
    if (mode !== "list" || openId !== null || !canSeeMoney) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api<RepairStats>(`/repairs/stats?${new URLSearchParams({ search, status })}`)
        .then((result) => {
          if (!cancelled) setStats(typeof result?.due === "number" ? result : null);
        })
        .catch(() => {
          if (!cancelled) setStats(null);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, openId, search, status, listVersion, canSeeMoney]);

  useEffect(() => {
    if (openId === null) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    api<Detail>(`/repairs/${openId}`)
      .then((result) => {
        if (!cancelled) setDetail(result);
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e, "تعذر تحميل التذكرة"));
      });
    return () => {
      cancelled = true;
    };
  }, [openId]);

  // Single-print UI busy-guard (mirrors SaleReceipt): ignore re-entry while a print is in flight.
  const stickerBusy = useRef(false);
  async function printSticker(ticketId: number) {
    if (stickerBusy.current) return;
    stickerBusy.current = true;
    try {
      await api(`/print/repairs/${ticketId}/sticker`, { method: "POST" });
      toast.toast({ kind: "success", title: "تمت طباعة الاستيكر", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذرت طباعة الاستيكر",
        message: errorText(e, "حدث خطأ أثناء طباعة الاستيكر"),
        persistent: true,
      });
    } finally {
      stickerBusy.current = false;
    }
  }

  function refreshDetail(id: number) {
    api<Detail>(`/repairs/${id}`)
      .then((next) => setDetail(next))
      .catch((e) => setError(errorText(e, "تعذر تحميل التذكرة")));
  }

  function handleCreated(created: Detail) {
    toast.toast({
      kind: "success",
      title: "تم استلام الجهاز",
      message: `تذكرة صيانة رقم ${created.number}`,
    });
    setMode("list");
    setDetail(created);
    setOpenPanel(null);
    setOpenId(created.id);
    setListVersion((v) => v + 1);
    void printSticker(created.id);
    // The deposit dialog follows a successful intake immediately, when allowed.
    if (can("action.repair.collectPayment")) setDepositTicketId(created.id);
  }

  function openTicket(row: Row, panel: Panel = null) {
    setError("");
    setOpenPanel(panel);
    setOpenId(row.id);
  }

  async function startWork(row: Row) {
    if (startingId !== null) return;
    setStartingId(row.id);
    setError("");
    try {
      await api(`/repairs/${row.id}/status`, {
        method: "POST",
        body: { status: "in_progress" },
      });
      toast.toast({
        kind: "success",
        title: "بدأت الصيانة",
        message: `تذكرة صيانة رقم ${row.number}`,
      });
      setListVersion((v) => v + 1);
    } catch (e) {
      setError(errorText(e, "تعذر بدء الصيانة"));
    } finally {
      setStartingId(null);
    }
  }

  const pages = Math.max(
    1,
    Math.ceil((data?.total ?? 0) / (data?.page_size ?? 10)),
  );

  if (!canView)
    return (
      <Card className="p-6 text-center text-slate-600">
        لا تملك صلاحية عرض الصيانة.
      </Card>
    );

  return (
    <div className="space-y-6">
      {openId === null && (
        <PageHeader
          icon={Wrench}
          title="الصيانة"
          subtitle="استلام الأجهزة ومتابعة الإصلاح والعربون والتسليم"
          action={
            <Button
              variant={mode === "create" ? "ghost" : "primary"}
              onClick={() => {
                if (
                  mode === "create" &&
                  intakeDirty &&
                  !window.confirm("لديك بيانات غير محفوظة. هل تريد الرجوع للقائمة؟")
                )
                  return;
                setMode(mode === "create" ? "list" : "create");
              }}
            >
              {mode === "create" ? (
                <>
                  <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                  رجوع للقائمة
                </>
              ) : (
                <>
                  <Plus className="ml-2 h-4 w-4" aria-hidden="true" />
                  استلام جهاز
                </>
              )}
            </Button>
          }
        />
      )}

      {mode === "create" && openId === null ? (
        <div className="space-y-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-xl font-bold text-slate-900">استلام جهاز جديد</h2>
            <p className="mt-1 text-sm text-slate-500">
              العميل، الجهاز، العطل، القفل، والسعر في صفحة واحدة. المطلوب بس: الاسم والتليفون والموديل والعطل.
            </p>
          </div>
          <TicketForm
            busy={false}
            submitLabel="حفظ التذكرة"
            onCreated={(created) => void handleCreated(created)}
            onCancel={() => setMode("list")}
            onDirtyChange={setIntakeDirty}
          />
        </div>
      ) : openId !== null ? (
        detail ? (
          <TicketDetail
            key={detail.id}
            ticket={detail}
            initialPanel={openPanel}
            onChange={(next) => {
              setDetail(next);
              setListVersion((v) => v + 1);
            }}
            onClose={() => {
              setOpenId(null);
              setOpenPanel(null);
              setListVersion((v) => v + 1);
            }}
          />
        ) : (
          <Card>
            <div className="py-8 text-center text-slate-500">جاري التحميل…</div>
          </Card>
        )
      ) : (
        <RepairList
          tabs={tabs.map((tab) =>
            tab.key === "ready" && canDeliver && readyCount !== null
              ? { ...tab, label: `جاهزة (${readyCount})` }
              : tab,
          )}
          status={status}
          onStatus={(key) => {
            setStatus(key);
            setPage(1);
          }}
          search={search}
          onSearch={(value) => {
            setSearch(value);
            setPage(1);
          }}
          data={data}
          loading={loading}
          error={error}
          page={page}
          pages={pages}
          onPage={setPage}
          stats={stats}
          readyCount={readyCount}
          canSeeMoney={canSeeMoney}
          canDeliver={canDeliver}
          canStart={canStart}
          busyId={startingId}
          onOpen={openTicket}
          onStart={(row) => void startWork(row)}
        />
      )}

      <Modal
        open={depositTicketId !== null}
        title="العربون"
        size="md"
        mode="form"
        onClose={() => setDepositTicketId(null)}
        footer={
          <Button variant="ghost" onClick={() => setDepositTicketId(null)}>
            بدون عربون
          </Button>
        }
      >
        {depositTicketId !== null && (
          <DepositForm
            ticketId={depositTicketId}
            busy={false}
            onDone={() => {
              setDepositTicketId(null);
              refreshDetail(depositTicketId);
              setListVersion((v) => v + 1);
            }}
          />
        )}
      </Modal>
    </div>
  );
}
