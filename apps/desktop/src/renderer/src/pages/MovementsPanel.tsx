import { useEffect, useState } from "react";
import { api, ApiRequestError } from "../lib/api";
import { ar } from "../lib/ar";
import { usePermissions } from "../lib/usePermissions";
import { Button, Card, Field, Input, Money, Select, Table } from "../components/ui";
import { X } from "lucide-react";

type LedgerRow = {
  source: string;
  id: number;
  product_id: number | null;
  product_name: string | null;
  phone_id: number | null;
  imei: string | null;
  name: string;
  qty: number;
  unit_cost: number;
  unit_price: number | null;
  reason: string;
  at: string;
  ref_type: string | null;
  ref_id: number | null;
  invoice_number: number | null;
  invoice_date: string | null;
};

export function MovementsPanel() {
  const { can } = usePermissions();
  const canViewCost = can("view.cost");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [items, setItems] = useState<LedgerRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setLoading(true);
    setError("");
    const q = new URLSearchParams({ page: "1", page_size: "60" });
    for (const [k, v] of Object.entries(filters)) if (v) q.set(k, v);
    try {
      setItems(
        (await api<{ items: LedgerRow[] }>(`/inventory/ledger?${q}`)).items,
      );
    } catch (e) {
      setError(
        e instanceof ApiRequestError ? e.messageAr : ar.movementLog.noMovements,
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [filters]);
  const set = (key: string) => (e: { target: { value: string } }) =>
    setFilters((f) => ({ ...f, [key]: e.target.value }));
  const clear = () => {
    setFilters({});
  };
  return (
    <div className="space-y-4" data-testid="movements-panel">
      <div className="flex flex-wrap items-end gap-3.5">
        <div className="min-w-[160px] flex-1">
          <Field label={ar.movementLog.movementType}>
            <Select value={filters.reason ?? ""} onChange={set("reason")}>
              {[
                "",
                "sale",
                "purchase",
                "sale_return",
                "purchase_return",
                "repair_use",
                "adjustment",
                "stocktake",
              ].map((r) => (
                <option key={r} value={r}>
                  {r ? r : "…"}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="min-w-[160px] flex-1">
          <Field label={ar.movementLog.device}>
            <Select
              value={filters.phone_condition ?? ""}
              onChange={set("phone_condition")}
            >
              <option value="">…</option>
              <option value="new">{ar.phones.conditionNew}</option>
              <option value="used">{ar.phones.conditionUsed}</option>
            </Select>
          </Field>
        </div>
        <div className="min-w-[220px] flex-[2]">
          <Field label={ar.movementLog.q}>
            <Input
              value={filters.q ?? ""}
              onChange={set("q")}
              placeholder={ar.movementLog.q}
            />
          </Field>
        </div>
        <div>
          <div className="mb-1.5 flex gap-3 text-[13px] font-semibold text-slate-600">
            <span className="flex-1">{ar.movementLog.periodFrom}</span>
            <span className="flex-1">{ar.movementLog.periodTo}</span>
          </div>
          <div className="flex h-[46px] items-center rounded-xl border border-line bg-white focus-within:ring-2 focus-within:ring-brand/40">
            <Input
              type="date"
              aria-label={ar.movementLog.periodFrom}
              className="!h-full !rounded-none !border-0 !bg-transparent focus:!ring-0"
              value={filters.from ?? ""}
              onChange={set("from")}
            />
            <span className="h-6 w-px shrink-0 bg-slate-200" aria-hidden />
            <Input
              type="date"
              aria-label={ar.movementLog.periodTo}
              className="!h-full !rounded-none !border-0 !bg-transparent focus:!ring-0"
              value={filters.to ?? ""}
              onChange={set("to")}
            />
          </div>
        </div>
        <Button type="button" variant="ghost" onClick={clear}>
          <X className="me-2 inline-block h-4 w-4" aria-hidden />
          {ar.common.close}
        </Button>
      </div>
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-700"
        >
          {error}
        </div>
      )}
      {loading && !items.length ? (
        <div className="space-y-3 p-4" data-testid="movements-skeleton">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100" />
          ))}
        </div>
      ) : !items.length ? (
        <div className="py-8 text-center text-slate-500">
          {ar.movementLog.noMovements}
        </div>
      ) : (
        <Card>
          <Table>
            <thead>
              <tr>
                <th className="p-3">{ar.movementLog.source}</th>
                <th className="p-3">{ar.movementLog.item}</th>
                <th className="p-3">{ar.movementLog.movement}</th>
                <th className="p-3">{ar.movementLog.qty}</th>
                {canViewCost && <th className="p-3">{ar.movementLog.cost}</th>}
                <th className="p-3">{ar.movementLog.date}</th>
                <th className="p-3">{ar.movementLog.ref}</th>
                <th className="p-3">IMEI</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={`${row.source}-${row.id}`} className="border-t">
                  <td className="p-3">{row.source}</td>
                  <td className="p-3">{row.name}</td>
                  <td className="p-3">{row.reason}</td>
                  <td className="p-3 ltr-num font-bold">{row.qty}</td>
                  {canViewCost && (
                    <td className="p-3">
                      {row.unit_cost ? <Money value={row.unit_cost} /> : ""}
                    </td>
                  )}
                  <td className="p-3 text-xs">{row.at}</td>
                  <td className="p-3">
                    {row.ref_type && row.ref_id
                      ? `${row.ref_type} #${row.ref_id}` +
                        (row.invoice_number ? ` (${row.invoice_number})` : "")
                      : ""}
                  </td>
                  <td className="p-3 ltr-num">{row.imei || ""}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
    </div>
  );
}
