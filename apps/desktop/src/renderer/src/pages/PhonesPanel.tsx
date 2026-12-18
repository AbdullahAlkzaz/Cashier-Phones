import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { egpToPiasters, formatCompactNumber } from "@cashier/shared";
import { api, apiBlob, apiMultipartList, ApiRequestError } from "../lib/api";
import { ar } from "../lib/ar";
import { usePermissions } from "../lib/usePermissions";
import { useToast } from "../components/Toast";
import {
  Button,
  Card,
  Field,
  formatCount,
  Input,
  Modal,
  Money,
  Select,
  StatCard,
  Table,
} from "../components/ui";
import { Plus, Smartphone, Trash2, Upload, X } from "lucide-react";
import { ErrorSummary } from "../components/forms/ErrorSummary";
import { useFormValidation, type FieldSpec, type FormError } from "../components/forms/useFormValidation";
import type { InventorySummary } from "./InventoryPage";
import { DeviceModelPicker } from "../components/DeviceModelPicker";
import { buildNewPhoneBatchBody, buildUsedPhoneBody, shouldClearPickedBrand } from "./phonesPanelLogic";

type Phone = {
  id: number;
  brand: string;
  model: string;
  storage: string | null;
  color: string | null;
  imei: string;
  imei2: string | null;
  serial: string | null;
  cost_price: number;
  sale_price: number;
  min_sale_price: number;
  condition: string;
  condition_notes: string | null;
  status: string;
  image_count?: number;
  supplier_name?: string | null;
  days_in_stock?: number;
};
type Model = { id: number; name: string };
type Row = {
  imei: string;
  imei2: string;
  serial: string;
  storage?: string;
  color?: string;
  cost: string;
  sale: string;
  minSale: string;
  files: File[];
};

const phoneStates = [
  "",
  "in_stock",
  "sold",
  "reserved",
  "returned_to_supplier",
  "damaged",
] as const;
const imeiOk = (value: string) => /^\d{14,15}$/.test(value);

function PhoneThumb({ phone }: { phone: Phone }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    api<Array<{ id: number }>>(`/phones/${phone.id}/images`)
      .then(async (rows) => {
        if (!rows.length) return;
        objectUrl = await apiBlob(`/phones/${phone.id}/images/${rows[0]!.id}`)
          .then((blob) => URL.createObjectURL(blob))
          .catch(() => "");
        if (active) setSrc(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [phone.id]);
  const extra = Math.max(0, (phone.image_count ?? 0) - 1);
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <span className="grid h-10 w-10 place-items-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
        {src ? (
          <img src={src} alt="" className="h-full w-full object-cover" />
        ) : (
          <Smartphone className="h-5 w-5 text-slate-300" aria-hidden="true" />
        )}
      </span>
      {extra > 0 && (
        <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-xs font-bold text-slate-600" dir="ltr">
          +{formatCount(extra)}
        </span>
      )}
    </span>
  );
}

function PhoneImgsList({
  phoneId,
  onDelete,
}: {
  phoneId: number;
  onDelete?: (phoneId: number, imageId: number) => void;
}) {
  const [images, setImages] = useState<
    Array<{ id: number; path: string; thumb_path: string }>
  >([]);
  const [srcs, setSrcs] = useState<Record<number, string>>({});
  useEffect(() => {
    void api<Array<{ id: number; path: string; thumb_path: string }>>(
      `/phones/${phoneId}/images`,
    )
      .then(setImages)
      .catch(() => undefined);
  }, [phoneId]);
  useEffect(() => {
    void Promise.all(
      images.map((img) =>
        apiBlob(`/phones/${phoneId}/images/${img.id}`)
          .then((b) => URL.createObjectURL(b))
          .catch(() => ""),
      ),
    ).then((urls) => {
      const next: Record<number, string> = {};
      images.forEach((img, i) => {
        if (urls[i]) next[img.id] = urls[i]!;
      });
      setSrcs(next);
    });
  }, [images, phoneId]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="font-semibold">{ar.phones.photosList}</p>
      {images.map((img) => (
        <div key={img.id} className="relative">
          <img
            src={srcs[img.id]}
            alt=""
            className="h-20 w-24 rounded-lg object-cover border border-slate-200 bg-white"
          />
          {onDelete && (
            <button
              type="button"
              className="absolute -top-1 -right-1 hidden h-5 w-5 place-items-center rounded-full bg-red-500 text-xs text-white hover:bg-red-600 group-hover:grid"
              onClick={() => onDelete(phoneId, img.id)}
            >
              <Trash2 className="h-3 w-3" aria-hidden />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function PhonesPanel() {
  const { can } = usePermissions();
  const canManagePhones = can("action.phone.manage");
  const canViewCost = can("view.cost");
  const [models, setModels] = useState<Model[]>([]);
  const [phones, setPhones] = useState<Phone[]>([]);
  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("in_stock");
  const [condition, setCondition] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<{
    mode: "new" | "used";
    modelName: string;
  } | null>(null);
  const [details, setDetails] = useState<Phone | null>(null);
  const [priceEdit, setPriceEdit] = useState({ sale: "", min: "" });
  const [priceMsg, setPriceMsg] = useState("");
  useEffect(() => {
    setPriceEdit({
      sale: details?.sale_price ? String(details.sale_price / 100) : "",
      min: details?.min_sale_price ? String(details.min_sale_price / 100) : "",
    });
    setPriceMsg("");
  }, [details?.id]);
  async function savePrice() {
    if (!details) return;
    const isUsed = details.condition === "used";
    const sale = egpToPiasters(priceEdit.sale);
    const min = isUsed ? egpToPiasters(priceEdit.min) : null;
    if (sale === null || sale <= 0) return setPriceMsg("أدخل سعر بيع صحيح");
    if (isUsed && (min === null || min <= 0 || min > sale))
      return setPriceMsg("الحد الأدنى يجب أن يكون أقل من أو يساوي سعر البيع");
    try {
      await api(`/phones/${details.id}`, {
        method: "PATCH",
        body: isUsed ? { sale_price: sale, min_sale_price: min } : { sale_price: sale },
      });
      await loadPhones();
      setDetails((d) => (d ? { ...d, sale_price: sale, min_sale_price: min ?? d.min_sale_price } : d));
      setPriceMsg("تم تحديث السعر");
    } catch (e) {
      setPriceMsg(e instanceof ApiRequestError ? e.messageAr : ar.phones.error);
    }
  }
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setSlot(document.getElementById("phones-action-slot"));
  }, []);
  async function loadPhones() {
    setLoading(true);
    setError("");
    try {
      const page = await api<{ items: Phone[]; total: number }>(
        `/phones?page=1&page_size=40&search=${encodeURIComponent(search)}${status ? `&status=${status}` : ""}${condition ? `&condition=${condition}` : ""}`,
      );
      setPhones(page.items);
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.messageAr : ar.phones.error);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void api<{ items: Model[] }>("/products?page=1&page_size=50&search=")
      .then((page) => setModels(page.items))
      .catch(() => undefined);
    void api<InventorySummary>("/inventory/summary")
      .then(setSummary)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    void loadPhones();
  }, [search, status, condition]);
  const deletePhoto = (phoneId: number, imageId: number) => {
    void api(`/phones/${phoneId}/images/${imageId}`, { method: "DELETE" })
      .catch(() => undefined)
      .then(() => setDetails((d) => d));
  };
  // السعر يُعدّل داخل تفاصيل الهاتف: النافذة عرض، وتتحول إلى فورم عند أول تعديل.
  const priceDirty =
    details !== null &&
    (priceEdit.sale !== (details.sale_price ? String(details.sale_price / 100) : "") ||
      priceEdit.min !== (details.min_sale_price ? String(details.min_sale_price / 100) : ""));

  if (editor)
    return (
      <PhonesEditor
        mode={editor.mode}
        modelName={editor.modelName}
        onClose={() => setEditor(null)}
        onDone={() => {
          setEditor(null);
          void loadPhones();
        }}
      />
    );

  const states: Record<string, string> = {
    in_stock: ar.phones.statusInStock,
    sold: ar.phones.statusSold,
    reserved: ar.phones.statusReserved,
    returned_to_supplier: ar.phones.statusReturned,
    damaged: ar.phones.statusDamaged,
  };
  const availabilityTone = (status: string) =>
    status === "in_stock"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
      : status === "reserved"
        ? "bg-amber-50 text-amber-700 ring-amber-200"
        : "bg-slate-100 text-slate-600 ring-slate-200";
  const hasSupplier = phones.some((phone) => Boolean(phone.supplier_name));
  const allConditions = ar.phones.allConditions;
  return (
    <div className="space-y-4" data-testid="phones-panel">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard compact
          label={ar.phones.availableForSale}
          value={formatCompactNumber(summary?.phones_available ?? 0)}
          icon={Smartphone}
        />
        {canViewCost && (
          <StatCard compact
            label={ar.phones.availableCost}
            value={<Money compact value={summary?.phones_available_cost ?? 0} tone="inherit" />}
          />
        )}
        <StatCard compact
          label={ar.phones.soldThisMonth}
          value={formatCompactNumber(summary?.phones_sold_this_month ?? 0)}
        />
      </div>
      <div className="flex flex-wrap items-end gap-3.5">
        <div className="min-w-[260px] flex-[2]">
          <Field label={ar.phones.searchPhones}>
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={ar.phones.searchPhones}
            />
          </Field>
        </div>
        <div className="min-w-[180px] flex-1">
          <Field label={ar.phones.statusFilter}>
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              {phoneStates.map((s) => (
                <option key={s} value={s}>
                  {s ? (states[s] ?? s) : allConditions}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="min-w-[180px] flex-1">
          <Field label={ar.phones.conditionFilter}>
            <Select
              value={condition}
              onChange={(e) => setCondition(e.target.value)}
            >
              <option value="">{allConditions}</option>
              <option value="new">{ar.phones.conditionNew}</option>
              <option value="used">{ar.phones.conditionUsed}</option>
            </Select>
          </Field>
        </div>
        {slot && canManagePhones && createPortal(<Button
          onClick={() => setEditor({ mode: "new", modelName: "" })}
        >
          <Plus className="me-2 inline-block h-4 w-4" aria-hidden />
          إضافة هاتف (رصيد افتتاحي)
        </Button>, slot)}
      </div>
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-700"
        >
          {error}
        </div>
      )}
      {loading && !phones.length ? (
        <div className="space-y-3 p-4" data-testid="phones-skeleton">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100" />
          ))}
        </div>
      ) : !phones.length ? (
        error ? null : (
          <div className="flex min-h-[230px] flex-col items-center justify-center gap-3.5 rounded-[20px] border border-slate-200 bg-white text-slate-500">
            <div className="grid h-16 w-16 place-items-center rounded-full bg-brand-soft text-brand">
              <Smartphone className="h-8 w-8" aria-hidden />
            </div>
            <span>{ar.phones.noPhones}</span>
          </div>
        )
      ) : (
        <Card>
          <Table>
            <thead>
              <tr>
                <th className="p-3">{ar.phones.model}</th>
                <th className="p-3">{ar.phones.imei1}</th>
                <th className="p-3">{ar.phones.condition}</th>
                {canViewCost && <th className="p-3">{ar.phones.cost}</th>}
                <th className="p-3">{ar.inventory.salePrice}</th>
                {hasSupplier && <th className="p-3">{ar.phones.supplier}</th>}
                <th className="p-3">{ar.phones.daysInStock}</th>
              </tr>
            </thead>
            <tbody>
              {phones.map((phone) => (
                <tr
                  key={phone.id}
                  className="cursor-pointer border-t hover:bg-slate-50"
                  onClick={() => setDetails(phone)}
                >
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      <PhoneThumb phone={phone} />
                      <span className="max-w-[180px] truncate font-semibold">
                        {phone.brand} {phone.model}
                      </span>
                    </div>
                  </td>
                  <td className="p-3">
                    <bdi dir="ltr" className="tabular-nums">{phone.imei}</bdi>
                    {(phone.imei2 || phone.serial) && (
                      <span className="block text-xs text-slate-400" dir="ltr">
                        {[phone.imei2, phone.serial].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>
                        {phone.condition === "new"
                          ? ar.phones.conditionNew
                          : ar.phones.conditionUsed}
                      </span>
                      <span className={`rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${availabilityTone(phone.status)}`}>
                        {states[phone.status] ?? phone.status}
                      </span>
                    </div>
                  </td>
                  {canViewCost && (
                    <td className="p-3">
                      {phone.cost_price ? (
                        <Money value={phone.cost_price} />
                      ) : (
                        "—"
                      )}
                    </td>
                  )}
                  <td className="p-3">
                    {phone.sale_price ? (
                      <Money value={phone.sale_price} />
                    ) : (
                      "—"
                    )}
                    {canViewCost && phone.condition === "used" && phone.min_sale_price ? (
                      <span className="block text-xs text-slate-400">
                        {ar.phones.minSale} <Money value={phone.min_sale_price} />
                      </span>
                    ) : null}
                  </td>
                  {hasSupplier && (
                    <td className="p-3">{phone.supplier_name || "—"}</td>
                  )}
                  <td className="p-3">
                    <bdi dir="ltr" className="tabular-nums">
                      {formatCount(phone.days_in_stock ?? 0)}
                    </bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      <Modal
        open={details !== null}
        mode={priceDirty ? "form" : "view"}
        dirty={priceDirty}
        size="lg"
        testId="phone-details"
        title={details ? `${details.brand} ${details.model}` : ""}
        subtitle={
          details ? (
            <bdi dir="ltr">
              {details.imei}
              {details.imei2 ? ` · ${details.imei2}` : ""}
              {details.serial ? ` · ${details.serial}` : ""}
            </bdi>
          ) : undefined
        }
        onClose={() => setDetails(null)}
      >
        {details && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-slate-500">{ar.phones.condition}</p>
                <p className="font-semibold">
                  {details.condition === "new"
                    ? ar.phones.conditionNew
                    : ar.phones.conditionUsed}
                </p>
              </div>
              <div>
                <p className="text-slate-500">التوفر</p>
                <p className="font-semibold">
                  {details.status === "in_stock"
                    ? ar.phones.statusInStock
                    : details.status === "sold"
                      ? ar.phones.statusSold
                      : (states[details.status] ?? details.status)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">{ar.phones.supplier}</p>
                <p className="font-semibold">{details.supplier_name || "—"}</p>
              </div>
              <div>
                <p className="text-slate-500">{ar.phones.daysInStock}</p>
                <p className="font-semibold" dir="ltr">
                  {formatCount(details.days_in_stock ?? 0)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-4 text-sm">
              <span>
                {ar.inventory.salePrice}: <Money value={details.sale_price} />
              </span>
              {canViewCost && (
                <span>
                  {ar.phones.cost}: <Money value={details.cost_price} />
                </span>
              )}
              {canViewCost && details.condition === "used" && details.min_sale_price > 0 && (
                <span>
                  {ar.phones.minSale}: <Money value={details.min_sale_price} />
                </span>
              )}
            </div>
            {details.condition_notes && (
              <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
                {details.condition_notes}
              </p>
            )}
            {canManagePhones && (
              <div className="flex flex-wrap items-end gap-3.5 border-t pt-4">
                <div className="w-44">
                  <Field label={ar.inventory.salePrice}>
                    <Input type="number" min="0" step="0.01" inputMode="decimal" value={priceEdit.sale} onChange={(e) => setPriceEdit((p) => ({ ...p, sale: e.target.value }))} />
                  </Field>
                </div>
                {details.condition === "used" && (
                  <div className="w-56">
                    <Field label={ar.phones.minSale}>
                      <Input type="number" min="0" step="0.01" inputMode="decimal" value={priceEdit.min} onChange={(e) => setPriceEdit((p) => ({ ...p, min: e.target.value }))} />
                    </Field>
                  </div>
                )}
                <Button type="button" onClick={() => void savePrice()}>
                  تحديث السعر
                </Button>
                {priceMsg && <span className="text-sm text-slate-600">{priceMsg}</span>}
              </div>
            )}
            <PhoneImgsList
              phoneId={details.id}
              onDelete={canManagePhones ? deletePhoto : undefined}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}

function FileEditor({
  row,
  index,
  onChange,
}: {
  row: Row;
  index: number;
  onChange: (i: number, key: "files", v: File[]) => void;
}) {
  const [previews, setPreviews] = useState<string[]>([]);
  function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    for (const u of previews) if (u.startsWith("blob:")) URL.revokeObjectURL(u);
    setPreviews(files.map((f) => URL.createObjectURL(f)));
    onChange(index, "files", files);
  }
  const remove = (i: number) => {
    for (const u of previews) if (u.startsWith("blob:")) URL.revokeObjectURL(u);
    onChange(index, "files", previews[i] ? [] : row.files);
    setPreviews([]);
  };
  useEffect(
    () => () =>
      previews.forEach((u) => u.startsWith("blob:") && URL.revokeObjectURL(u)),
    [],
  );
  return (
    <Field label={ar.phones.photos}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-10 cursor-pointer items-center rounded-xl bg-white px-4 text-sm font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-100">
          <Upload className="me-2 h-4 w-4" aria-hidden />
          {ar.phones.photoHelp}
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            onChange={choose}
          />
        </label>
        {previews.map((src, i) => (
          <span key={i} className="relative">
            <img
              src={src}
              alt=""
              className="h-10 w-12 rounded-lg object-cover border border-slate-200"
            />
            <button
              type="button"
              className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-red-500 text-white hover:bg-red-600"
              onClick={() => remove(i)}
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </span>
        ))}
        {row.files.length > 0 && !previews.length && (
          <span className="text-xs text-slate-500">{ar.phones.photoHelp}</span>
        )}
      </div>
    </Field>
  );
}

const PHONES_SPECS: FieldSpec[] = [
  { id: "modelName", label: "اسم الموديل" },
  { id: "rows", label: "الهواتف المحفوظة" },
];

function PhonesEditor({
  mode,
  modelName: modelNameProp,
  onClose,
  onDone,
}: {
  mode: "new" | "used";
  modelName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [modelName, setModelName] = useState(modelNameProp);
  const [modelSelectedLabel, setModelSelectedLabel] = useState<string | null>(null);
  const [modelBrand, setModelBrand] = useState<string | null>(null);
  const [modeToggle, setModeToggle] = useState<"new" | "used">(mode);
  const [rows, setRows] = useState<Row[]>(
    mode === "used"
      ? [{ imei: "", imei2: "", serial: "", cost: "", sale: "", minSale: "", files: [] }]
      : [
          {
            imei: "",
            imei2: "",
            serial: "",
            storage: "",
            color: "",
            cost: "",
            sale: "", minSale: "", files: [],
          },
        ],
  );
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const costs = rows.map((r) => egpToPiasters(r.cost));
  const sales = rows.map((r) => egpToPiasters(r.sale));
  const mins = rows.map((r) => egpToPiasters(r.minSale));
  const valid =
    !!modelName.trim() &&
    (modeToggle !== "used" ||
      (notes.trim().length > 0 && rows[0]!.files.length > 0)) &&
    rows.every(
      (r, i) =>
        imeiOk(r.imei) &&
        costs[i] !== null && costs[i]! > 0 &&
        sales[i] !== null && sales[i]! > 0 &&
        (modeToggle !== "used" ||
          (mins[i] !== null && mins[i]! > 0 && mins[i]! <= sales[i]!)),
    );
  const editorForm = useFormValidation();
  function setRow(i: number, key: keyof Row, value: Row[keyof Row]) {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const local: FormError[] = [];
    if (!valid)
      local.push({ fieldId: "modelName", label: "اسم الموديل", message: "اسم الموديل، IMEI والأسعار مطلوبة" });
    const errs = editorForm.validate(PHONES_SPECS, null, { modelName, rows: rows.map((r) => r.imei) }, local);
    if (errs.length) {
      editorForm.focusFirst();
      return;
    }
    setSaving(true);
    setError("");
    const failedPhotos: string[] = [];
    try {
      if (modeToggle === "new") {
        const created = await api<Array<{ id: number }>>("/phones/new", {
          method: "POST",
          body: buildNewPhoneBatchBody({ modelName, brand: modelBrand, rows }),
        });
        for (const [i, phone] of created.entries()) {
          if (!rows[i]!.files.length) continue;
          try {
            await apiMultipartList(
              `/phones/${phone.id}/images`,
              rows[i]!.files,
            );
          } catch {
            failedPhotos.push(rows[i]!.imei);
          }
        }
      } else {
        const created = await api<{ id: number }>("/phones/used", {
          method: "POST",
          body: buildUsedPhoneBody({
            modelName,
            brand: modelBrand,
            row: rows[0]!,
            minSale: rows[0]!.minSale,
            conditionNotes: notes,
          }),
        });
        if (rows[0]!.files.length) {
          try {
            await apiMultipartList(
              `/phones/${created.id}/images`,
              rows[0]!.files,
            );
          } catch {
            failedPhotos.push(rows[0]!.imei);
          }
        }
      }
      if (failedPhotos.length)
        toast.toast({
          kind: "warning",
          title: "الهاتف اتسجل لكن الصور ما اترفعتش",
          message: `افتح تفاصيل الهاتف وارفع الصور تاني. IMEI: ${failedPhotos.join("، ")}`,
          persistent: true,
        });
      else
        toast.toast({
          kind: "success",
          title: ar.phones.successSaved,
          message: ar.phones.successSaved,
        });
      onDone();
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.messageAr : ar.phones.error);
      toast.toast({
        kind: "error",
        title: ar.phones.error,
        message: e instanceof ApiRequestError ? e.messageAr : ar.phones.error,
        persistent: true,
      });
    } finally {
      setSaving(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4" data-testid="phones-editor">
      <ErrorSummary form={editorForm} />
      <div
        role="note"
        className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"
      >
        رصيد افتتاحي: الإضافة من هنا لا تخصم من الخزنة ولا تسجّل بيانات بائع.
        للشراء الفعلي استخدم فاتورة شراء من صفحة المشتريات.
      </div>
      <Card className="space-y-3">
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1">
            <DeviceModelPicker
              id="phone-model-name"
              label={ar.phones.model}
              value={modelName}
              selectedLabel={modelSelectedLabel}
              onChangeText={(next) => {
                if (shouldClearPickedBrand(modelSelectedLabel, next)) {
                  setModelSelectedLabel(null);
                  setModelBrand(null);
                }
                setModelName(next);
              }}
              onPick={(item) => {
                const model = item.model?.trim() || item.label;
                setModelSelectedLabel(model);
                setModelBrand(item.brand?.trim() || null);
                setModelName(model);
              }}
              placeholder="اسم الموديل"
            />
            {modelBrand ? (
              <p className="px-1 text-xs text-slate-500">الماركة: {modelBrand}</p>
            ) : null}
          </div>
        <Field label={ar.phones.typeLabel}>
          <Select
            value={modeToggle}
            onChange={(e) => {
              const next = e.target.value as "new" | "used";
              setModeToggle(next);
              if (next === "used") setRows((rs) => rs.slice(0, 1));
            }}
          >
            <option value="new">{ar.phones.conditionNew}</option>
            <option value="used">{ar.phones.conditionUsed}</option>
          </Select>
        </Field></div>
        {rows.map((row, i) => (
          <div
            key={i}
            className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
          >
            <div className="flex items-center justify-between">
              <p className="font-semibold">
                {ar.phones.oneDevice} {i + 1}{" "}
                <span className="font-normal text-slate-400">
                  {modeToggle === "new"
                    ? ar.phones.conditionNew
                    : ar.phones.conditionUsed}
                </span>
              </p>
              {modeToggle === "new" && rows.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-8 w-8 px-0"
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                >
                  <Trash2 className="h-4 w-4 text-red-500" aria-hidden />
                </Button>
              )}
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="contents">
                <Field label="IMEI1">
                  <Input
                    required
                    value={row.imei}
                    onChange={(e) => setRow(i, "imei", e.target.value)}
                    placeholder="490154203237518"
                  />
                </Field>
                <Field label="IMEI2">
                  <Input
                    value={row.imei2}
                    onChange={(e) => setRow(i, "imei2", e.target.value)}
                    placeholder="مجازي، اختياري"
                  />
                </Field>
              </div>
              <Field label="سعر الشراء">
                <Input type="number" min="0" step="0.01" inputMode="decimal" required value={row.cost} onChange={(e) => setRow(i, "cost", e.target.value)} />
              </Field>
              <Field label="سعر البيع">
                <Input type="number" min="0" step="0.01" inputMode="decimal" required value={row.sale} onChange={(e) => setRow(i, "sale", e.target.value)} />
              </Field>
              {modeToggle === "used" && (
                <Field
                  label="الحد الأدنى للبيع (قابل للتفاوض)"
                  error={mins[i] !== null && sales[i] !== null && mins[i]! > sales[i]! ? "الحد الأدنى يجب ألا يزيد عن سعر البيع" : undefined}
                >
                  <Input type="number" min="0" step="0.01" inputMode="decimal" required value={row.minSale} onChange={(e) => setRow(i, "minSale", e.target.value)} />
                </Field>
              )}
            </div>
            <div className="grid gap-2 md:grid-cols-3">
              {modeToggle === "new" && (
                <>
                  <Field label={ar.phones.storage}>
                    <Input
                      value={row.storage}
                      onChange={(e) => setRow(i, "storage", e.target.value)}
                      placeholder="128GB"
                    />
                  </Field>
                  <Field label={ar.phones.color}>
                    <Input
                      value={row.color}
                      onChange={(e) => setRow(i, "color", e.target.value)}
                    />
                  </Field>
                </>
              )}
              <Field label={ar.phones.serial}>
                <Input
                  value={row.serial}
                  onChange={(e) => setRow(i, "serial", e.target.value)}
                  placeholder="S12345"
                />
              </Field>
            </div>
            <FileEditor row={row} index={i} onChange={setRow} />
            {modeToggle === "used" && !row.files.length && (
              <p className="text-xs text-red-600">
                صورة واحدة على الأقل مطلوبة للهاتف المستعمل
              </p>
            )}
          </div>
        ))}
        {modeToggle === "new" && (
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              setRows((rs) => [
                ...rs,
                {
                  imei: "",
                  imei2: "",
                  serial: "",
                  storage: "",
                  color: "",
                  cost: "",
                  sale: "", minSale: "", files: [],
                },
              ])
            }
          >
            <Plus className="me-2 h-4 w-4" aria-hidden />
            {ar.phones.addUnit}
          </Button>
        )}
      </Card>
      {modeToggle === "used" && (
        <Field label={ar.phones.notes}>
          <Input
            required
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={ar.phones.usedNotesPlaceholder}
          />
        </Field>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-700"
        >
          {error}
        </div>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          <Upload className="me-2 inline-block h-4 w-4" aria-hidden />
          {saving ? ar.phones.save : ar.phones.save}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          <X className="me-2 h-4 w-4" aria-hidden />
          {ar.phones.cancel}
        </Button>
      </div>
    </form>
  );
}
