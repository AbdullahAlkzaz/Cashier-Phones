import { clearQuickAction, peekQuickAction } from "../lib/quickActions";
import { ReturnPanel, ReturnsList } from "../components/ReturnPanel";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { egpToPiasters } from "@cashier/shared";
import {
  api,
  apiBlob,
  apiDeleteWithBody,
  apiDownload,
  apiMultipartList, apiUploadFile,
  ApiRequestError,
} from "../lib/api";
import { cairoDate } from "@cashier/shared";
import {
  Button,
  Card,
  Field,
  Input,
  Select,
  Table,
  Money,
  StatCard,
  arabicDate,
  formatAmount,
  formatCount,
  paymentStatusBadge,
  ActionMenu,
} from "../components/ui";
import { Tabs, type TabItem } from "../components/Tabs";
import { usePermissions } from "../lib/usePermissions";
import {
  PaymentPanel,
  resolvePaymentPlan,
  usePaymentMethods,
  type PayRow,
} from "../components/PaymentPanel";
import { useToast } from "../components/Toast";
import { DeviceModelPicker } from "../components/DeviceModelPicker";
import { ClipboardList, FilePlus2, FileText, RotateCcw, ShoppingCart, UserRound, X } from "lucide-react";
import { IndividualPurchases } from "./IndividualPurchases";
import { PurchaseOrdersPanel } from "./PurchaseOrdersPanel";
import { ErrorSummary } from "../components/forms/ErrorSummary";
import { FormField } from "../components/forms/FormField";
import { serverErrorsToFormErrors } from "../components/forms/serverErrors";
import { useFormValidation, type FieldSpec, type FormError } from "../components/forms/useFormValidation";
import { WhatsAppAction } from "../components/PhoneNumber";

type Kind = "products" | "phones";
type Account = { code: string; name: string; type: string; identifier: string | null };
type ProductOption = {
  id: number;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  current_qty: number;
  thumb_path?: string | null;
};
type Supplier = { id: number; name: string; phone?: string | null };
type Purchase = {
  id: number;
  number: number;
  kind: Kind;
  invoice_date: string;
  subtotal: number;
  tax: number;
  total: number;
  status: string;
  supplier_name?: string | null;
  supplier_id?: number | null;
  is_individual?: number;
  seller_name?: string | null;
  paid?: number;
  returned?: number;
  remaining?: number;
  payment_status?: "paid" | "partial" | "unpaid";
};
type PurchaseOverview = {
  month_purchases: number;
  month_invoice_count: number;
  month_returns: number;
  payable: number;
  overdue_count: number;
  overdue_amount: number;
};
type PurchaseDetail = Purchase & {
  discount: number;
  tax_rate_bp: number;
  notes?: string | null;
  items: Array<{
    id: number;
    product_id?: number | null;
    phone_id?: number | null;
    product_name?: string | null;
    phone_brand?: string | null;
    phone_model?: string | null;
    imei?: string | null;
    qty: number;
    unit_cost: number;
    line_total: number;
  }>;
};
type Page<T> = { items: T[]; page: number; page_size: number; total: number };
type ProductLine = {
  localId: string;
  product_id: number;
  name: string;
  qty: string;
  unit_cost: string;
  thumb_path?: string | null;
  // New product created together with the invoice (product_id is 0 until the server creates it).
  isNew?: boolean;
  type?: "accessory" | "spare_part";
  category_id?: number | null;
  sale_price?: string;
  barcode?: string;
  // receive mode
  order_item_id?: number;
  max_qty?: number;
  qty_ordered?: number;
  qty_received_before?: number;
  notArrived?: boolean;
  isExtra?: boolean;
};
// Arabic-Indic / Persian digits -> Western, and drop spaces (national id, IMEI)
const toWesternDigits = (v: string) =>
  v
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/\s+/g, "");

type Category = { id: number; name: string; is_active?: number };
type SellerLookup = {
  found: boolean;
  name: string | null;
  national_id: string | null;
  invoices: Array<{
    id: number;
    number: number;
    invoice_date: string;
    total: number;
    status: string;
  }>;
};
type PhoneLine = {
  localId: string;
  brand: string;
  model: string;
  storage: string;
  color: string;
  imei: string;
  imei2: string;
  serial: string;
  condition: "new" | "used";
  condition_notes: string;
  unit_cost: string;
  sale_price: string;
  min_sale_price: string;
  files: File[];
  // receive mode
  order_item_id?: number;
  device_model_id?: number;
  notArrived?: boolean;
  isExtra?: boolean;
};

const today = () => cairoDate();
const newId = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
// Egyptian numbers: digits only, +20 / 0020 / 20 prefixes become a leading 0.
const normalizeEgPhone = (value: string) => {
  const digits = value.replace(/\D/g, "");
  if (digits.startsWith("0020")) return "0" + digits.slice(4);
  if (digits.startsWith("20") && digits.length === 12) return "0" + digits.slice(2);
  return digits;
};

function purchaseStatusBadge(status: string) {
  if (status === "posted") return null;
  return (
    <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
      {status === "void" ? "ملغية" : "مسودة"}
    </span>
  );
}

type ReceiveOrder = {
  id: number; number: number; kind: Kind; supplier_id: number; supplier_name: string;
  items: Array<{ id: number; product_id: number | null; product_name: string | null; description: string | null; device_brand_name: string | null; device_model_name: string | null; device_model_id?: number | null; qty_ordered: number; qty_received: number; qty_remaining: number }>;
};
export function PurchasesPage({
  prefillSupplierId = null,
  onPrefillUsed,
  receiveOrderId = null,
  onReceiveOrderUsed,
  focusPurchaseId = null,
  onFocusUsed,
}: {
  prefillSupplierId?: number | null;
  onPrefillUsed?: () => void;
  receiveOrderId?: number | null;
  onReceiveOrderUsed?: () => void;
  /** Invoice chosen in the global search: open its details. */
  focusPurchaseId?: number | null;
  onFocusUsed?: () => void;
} = {}) {
  const { can } = usePermissions();
  const [mode, setMode] = useState<"list" | "create" | "individuals" | "returns" | "purchase_orders">(() =>
    peekQuickAction("purchase") ? "create" : "list",
  );
  useEffect(() => {
    clearQuickAction("purchase");
  }, []);
  const [list, setList] = useState<Page<Purchase> | null>(null);
  const [listSearch, setListSearch] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [overview, setOverview] = useState<PurchaseOverview | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<PurchaseDetail | null>(null);
  const [formSupplierId, setFormSupplierId] = useState<number | null>(null);
  const [receiveOrder, setReceiveOrder] = useState<ReceiveOrder | null>(null);

  // Coming from a supplier page: open the create form with that supplier selected.
  useEffect(() => {
    if (prefillSupplierId == null) return;
    onPrefillUsed?.();
    if (!can("action.purchase.create")) return;
    setFormSupplierId(prefillSupplierId);
    setMode("create");
    setDetail(null);
  }, [prefillSupplierId]);
  useEffect(() => {
    if (mode !== "create") { setFormSupplierId(null); setReceiveOrder(null); }
  }, [mode]);

  useEffect(() => {
    if (receiveOrderId == null) return;
    void (async () => {
      try {
        const order = await api<ReceiveOrder>(`/purchase-orders/${receiveOrderId}`);
        setReceiveOrder(order);
        setMode("create");
        setDetail(null);
      } catch (e) {
        setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل أمر الشراء");
      } finally {
        onReceiveOrderUsed?.();
      }
    })();
  }, [receiveOrderId]);
  useEffect(() => {
    if (focusPurchaseId == null) return;
    setMode("list");
    void openDetail(focusPurchaseId);
    onFocusUsed?.();
  }, [focusPurchaseId]);

  useEffect(() => {
    if (!can("page.purchases")) return;
    void api<Supplier[]>("/suppliers")
      .then((rows) => setSuppliers(Array.isArray(rows) ? rows : []))
      .catch(() => setSuppliers([]));
  }, [can]);

  useEffect(() => {
    if (!can("page.purchases")) return;
    void api<PurchaseOverview>("/purchases/summary")
      .then((result) => setOverview(result ?? null))
      .catch(() => setOverview(null));
  }, [can]);

  async function loadList() {
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams({
        page: String(page),
        page_size: "10",
        search: listSearch,
      });
      if (dateFrom) query.set("date_from", dateFrom);
      if (dateTo) query.set("date_to", dateTo);
      if (supplierId) query.set("supplier_id", supplierId);
      if (kindFilter) query.set("kind", kindFilter);
      if (statusFilter) query.set("payment_status", statusFilter);
      setList(await api<Page<Purchase>>(`/purchases?${query.toString()}`));
    } catch (e) {
      setError(
        e instanceof ApiRequestError
          ? e.messageAr
          : "تعذر تحميل فواتير المشتريات",
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (mode === "list") void loadList();
  }, [mode, page, listSearch, supplierId, kindFilter, statusFilter, dateFrom, dateTo]);
  useEffect(() => {
    if (detail)
      document
        .getElementById("purchase-details")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [detail?.id]);

  async function openDetail(id: number) {
    try {
      setDetail(await api<PurchaseDetail>(`/purchases/${id}`));
    } catch (e) {
      setError(
        e instanceof ApiRequestError
          ? e.messageAr
          : "تعذر تحميل تفاصيل الفاتورة",
      );
    }
  }

  if (!can("page.purchases"))
    return (
      <Card className="p-6 text-center text-slate-600">
        لا تملك صلاحية عرض المشتريات.
      </Card>
    );

  const tabs: TabItem[] = [
    { key: "list", label: "الفواتير", icon: FileText },
    ...(can("view.purchase_orders")
      ? [{ key: "purchase_orders", label: "تحت الطلب", icon: ClipboardList }]
      : []),
    ...(can("tab.purchases.individual")
      ? [{ key: "individuals", label: "مشتريات الأفراد", icon: UserRound }]
      : []),
    ...(can("tab.purchases.returns")
      ? [{ key: "returns", label: "مرتجعات الشراء", icon: RotateCcw }]
      : []),
  ];

  return (
    <div className="space-y-6" data-testid="purchases-view">
      <div className="sticky -top-8 z-20 -mx-8 -mt-8 flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 bg-surface px-8 pb-4 pt-8">
        <div className="flex items-center gap-3">
          <ShoppingCart className="h-7 w-7 text-brand" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-bold">المشتريات</h1>
            <p className="mt-1 text-slate-500">
              إضافة البضاعة إلى المخزون وخزينة المحل
            </p>
          </div>
        </div>
        {can("tab.purchases.new") && (
          <Button
            variant={mode === "create" ? "ghost" : "success"}
            onClick={() => {
              setMode(mode === "create" ? "list" : "create");
              setDetail(null);
            }}
          >
            {mode === "create" ? (
              <>
                <X className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
                قائمة الفواتير
              </>
            ) : (
              <>
                <FilePlus2 className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
                فاتورة شراء جديدة
              </>
            )}
          </Button>
        )}
      </div>
      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 p-4">
          {error}
        </div>
      )}
      {mode !== "create" && (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard compact
          label="مشتريات الشهر"
          value={<Money compact value={overview?.month_purchases ?? 0} tone="inherit" />}
          note={`${formatCount(overview?.month_invoice_count ?? 0)} فاتورة`}
        />
        <StatCard compact
          label="المستحق للموردين"
          value={<Money compact value={overview?.payable ?? 0} tone="inherit" />}
          tone="payable"
          note="باقي له"
        />
        <StatCard compact
          label="دفعات متأخرة"
          tone={(overview?.overdue_count ?? 0) > 0 ? "payable" : "default"}
          value={<Money compact value={overview?.overdue_amount ?? 0} tone="inherit" />}
          note={
            (overview?.overdue_count ?? 0) > 0
              ? `${formatCount(overview!.overdue_count)} دفعة متأخرة`
              : "لا توجد دفعات متأخرة"
          }
        />
        <StatCard compact
          label="مرتجعات الشهر"
          value={<Money compact value={overview?.month_returns ?? 0} tone="inherit" />}
          note="قيمة ما رُد للموردين"
        />
      </div>
      )}
      <Tabs
        tabs={tabs}
        active={mode === "create" ? "list" : mode}
        onChange={(key) => {
          setMode(key as typeof mode);
          setDetail(null);
        }}
      />
      {mode === "individuals" ? (
        <IndividualPurchases />
      ) : mode === "purchase_orders" ? (
        <PurchaseOrdersPanel onReceive={(id) => { void (async () => { try { const order = await api<ReceiveOrder>(`/purchase-orders/${id}`); setReceiveOrder(order); setMode("create"); setDetail(null); } catch (e) { setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل أمر الشراء"); } })(); }} />
      ) : mode === "returns" ? (
        <ReturnsList kind="purchase" />
      ) : mode === "create" ? (
        <PurchaseForm
          initialSupplierId={formSupplierId}
          receiveOrder={receiveOrder}
          onSaved={(saved) => {
            setDetail(saved);
            setMode("list");
            setReceiveOrder(null);
            void loadList();
          }}
        />
      ) : (
        <PurchaseList
          data={list}
          loading={loading}
          search={listSearch}
          setSearch={(value) => {
            setListSearch(value);
            setPage(1);
          }}
          suppliers={suppliers}
          supplierId={supplierId}
          setSupplierId={(value) => {
            setSupplierId(value);
            setPage(1);
          }}
          kindFilter={kindFilter}
          setKindFilter={(value) => {
            setKindFilter(value);
            setPage(1);
          }}
          statusFilter={statusFilter}
          setStatusFilter={(value) => {
            setStatusFilter(value);
            setPage(1);
          }}
          dateFrom={dateFrom}
          setDateFrom={(value) => {
            setDateFrom(value);
            setPage(1);
          }}
          dateTo={dateTo}
          setDateTo={(value) => {
            setDateTo(value);
            setPage(1);
          }}
          page={page}
          setPage={setPage}
          openDetail={openDetail}
        />
      )}
      {detail && (
        <PurchaseDetails
          purchase={detail}
          close={() => setDetail(null)}
          onUpdated={(updated) => {
            setDetail(updated);
            void loadList();
          }}
        />
      )}
    </div>
  );
}

/**
 * Part B: "المدفوع الآن" — the cash posted now, 0..total; the rest is the supplier's debt.
 * Individual sellers always pay the full amount (server-side: paid_now must equal the total).
 * The field is the default = total; the user may type 0 or a partial amount.
 */
export function resolvePaidNow(input: {
  isIndividual: boolean;
  total: number;
  paidNowStr: string;
}): number {
  if (input.isIndividual) return input.total;
  return egpToPiasters(input.paidNowStr) ?? input.total;
}

const PURCHASE_SPECS: FieldSpec[] = [
  { id: "kind", label: "نوع الفاتورة", path: "kind" },
  { id: "source", label: "مصدر الشراء", path: "source" },
  { id: "date", label: "تاريخ الفاتورة", path: "date" },
  { id: "supplier_id", label: "المورد", path: "supplier_id" },
  { id: "new_supplier", label: "اسم المورد الجديد", path: "new_supplier" },
  { id: "new_supplier_phone", label: "هاتف المورد", path: "new_supplier_phone" },
  { id: "seller.name", label: "اسم صاحب المبيع", path: "seller.name" },
  { id: "seller.phone", label: "رقم التليفون", path: "seller.phone" },
  { id: "seller.national_id", label: "الرقم القومي", path: "seller.national_id" },
];

function PurchaseForm({
  onSaved,
  initialSupplierId,
  receiveOrder = null,
}: {
  onSaved: (purchase: PurchaseDetail) => void;
  initialSupplierId?: number | null;
  receiveOrder?: ReceiveOrder | null;
}) {
  const { can, isOwner } = usePermissions();
  const canCreate = can("action.purchase.create");
  const toast = useToast();
  const [kind, setKind] = useState<Kind>("products");
  const [date, setDate] = useState(today());
  const [supplierId, setSupplierId] = useState(
    initialSupplierId ? String(initialSupplierId) : "",
  );
  const [newSupplier, setNewSupplier] = useState(false);
  const [supplierName, setSupplierName] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  const [source, setSource] = useState<"supplier" | "individual">("supplier");
  const [sellerName, setSellerName] = useState("");
  const [sellerPhone, setSellerPhone] = useState("");
  const [sellerNid, setSellerNid] = useState("");
  const [sellerHistory, setSellerHistory] = useState<SellerLookup | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [productLines, setProductLines] = useState<ProductLine[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [phoneLines, setPhoneLines] = useState<PhoneLine[]>([]);
  const [notes, setNotes] = useState("");
  const [taxEnabled, setTaxEnabled] = useState(false);
  const [taxRate, setTaxRate] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [closeWithReceived, setCloseWithReceived] = useState(false);
  const [showReceiveAddProduct, setShowReceiveAddProduct] = useState(false);
  const [receiveExtraPhoneModel, setReceiveExtraPhoneModel] = useState("");
  const [receiveExtraPhoneModelLabel, setReceiveExtraPhoneModelLabel] = useState<string | null>(null);
  const [showReceiveAddPhone, setShowReceiveAddPhone] = useState(false);
  const [receiveRequestId, setReceiveRequestId] = useState(() => newId());
  const [payRows, setPayRows] = useState<PayRow[]>([]);
  const {
    methods,
    loading: methodsLoading,
    error: methodsError,
  } = usePaymentMethods("shop");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [paidNowStr, setPaidNowStr] = useState("");
  const [selectedMethod, setSelectedMethod] = useState("");
  const [lastUsedMethod, setLastUsedMethod] = useState("");

  useEffect(() => {
    void api<Supplier[]>("/suppliers")
      .then(setSuppliers)
      .catch(() => undefined);
    void api<Category[] | { items?: Category[] }>("/categories")
      .then((result) =>
        setCategories(Array.isArray(result) ? result : (result.items ?? [])),
      )
      .catch(() => undefined);
    void api<Record<string, string>>("/settings")
      .then((settings) => {
        setTaxEnabled(settings.tax_enabled === "1");
        setTaxRate(Number(settings.tax_rate_bp || 0));
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!receiveOrder) return;
    setReceiveRequestId(newId());
    setKind(receiveOrder.kind);
    setSupplierId(String(receiveOrder.supplier_id));
    setNewSupplier(false);
    setSource("supplier");
    setCloseWithReceived(false);
    setNotes("");
    setProductLines([]);
    setPhoneLines([]);
    if (receiveOrder.kind === "products") {
      setProductLines(receiveOrder.items.map((it) => ({
        localId: newId(),
        product_id: Number(it.product_id),
        name: it.product_name ?? `#${it.product_id}`,
        qty: String(it.qty_remaining),
        unit_cost: "",
        order_item_id: it.id,
        max_qty: it.qty_remaining,
        qty_ordered: it.qty_ordered,
        qty_received_before: it.qty_received,
        notArrived: false,
        isExtra: false,
      })) as any);
    } else {
      setPhoneLines(receiveOrder.items.flatMap((it) => Array.from({ length: Math.max(0, it.qty_remaining) }, () => ({
        localId: newId(),
        brand: it.device_brand_name ?? "",
        model: it.device_model_name ?? it.description ?? "",
        storage: "",
        color: "",
        imei: "",
        imei2: "",
        serial: "",
        condition: "new" as const,
        condition_notes: "",
        unit_cost: "",
        sale_price: "0",
        min_sale_price: "0",
        files: [],
        order_item_id: it.id,
        device_model_id: (it as any).device_model_id ?? undefined,
        notArrived: false,
        isExtra: false,
      }))) as any);
    }
  }, [receiveOrder?.id]);
  useEffect(() => {
    if (!isOwner) return;
    void api<Account[]>("/accounts")
      .then(setAccounts)
      .catch(() => undefined);
  }, [isOwner]);
  useEffect(() => {
    if (kind !== "products") return;
    const timer = window.setTimeout(() => {
      void api<Page<ProductOption>>(
        `/products?page=1&page_size=20&active=1&search=${encodeURIComponent(productSearch)}`,
      )
        .then((result) => setProducts(result.items))
        .catch(() => setProducts([]));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [kind, productSearch]);

  useEffect(() => {
    const phone = normalizeEgPhone(sellerPhone);
    if (source !== "individual" || phone.length < 9) {
      setSellerHistory(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api<SellerLookup>(
        `/individual-purchases/lookup?phone=${encodeURIComponent(phone)}`,
      )
        .then((result) => {
          if (cancelled) return;
          setSellerHistory(result);
          if (result.found) {
            setSellerName((current) => current || (result.name ?? ""));
            setSellerNid((current) => current || (result.national_id ?? ""));
          }
        })
        .catch(() => {
          if (!cancelled) setSellerHistory(null);
        });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [source, sellerPhone]);

  const subtotal = useMemo(
    () =>
      kind === "products"
        ? productLines.reduce(
            (sum, line) =>
              sum +
              Number(line.qty || 0) * (egpToPiasters(line.unit_cost) ?? 0),
            0,
          )
        : phoneLines.reduce(
            (sum, line) => sum + (egpToPiasters(line.unit_cost) ?? 0),
            0,
          ),
    [kind, productLines, phoneLines],
  );
  const tax = taxEnabled ? Math.round((subtotal * taxRate) / 10000) : 0;
  const total = subtotal + tax;
  // Part B: "المدفوع الآن" — the cash posted now (0..total); the rest is the supplier's debt.
  const isIndividual = source === "individual";
  const paidNowPiasters = resolvePaidNow({ isIndividual, total, paidNowStr });
  const debtPiasters = Math.max(0, total - paidNowPiasters);
  const mainAccount = accounts.find((a) => a.code === "main");
  // The main safe stays owner-only; a staff session never sees it here.
  const paymentMethods =
    isOwner && mainAccount && !methods.some((m) => m.code === "main")
      ? [
          ...methods,
          { code: "main", name: mainAccount.name, type: "cash" as const, identifier: null, brand: null, holder_name: null },
        ]
      : methods;

  const onSelectMethod = (code: string) => {
    setSelectedMethod(code);
    setLastUsedMethod(code);
  };
  const onMethodUsed = (code: string) => setLastUsedMethod(code);
  // Auto-select when methods load: the last method the user used, else the shop/main safe (first).
  useEffect(() => {
    if (methodsLoading || methodsError) return;
    if (!payRows.length && !selectedMethod && paymentMethods.length > 0)
      setSelectedMethod(lastUsedMethod || paymentMethods[0]!.code);
  }, [methodsLoading, methodsError, paymentMethods, payRows, selectedMethod, lastUsedMethod]);
  const paymentPlan = resolvePaymentPlan({
    total,
    paidNow: paidNowPiasters,
    methodsLoaded: !methodsLoading && !methodsError && paymentMethods.length > 0,
    activeMethod: selectedMethod,
    splitRows: payRows,
  });
  const form = useFormValidation();

  function addProduct(product: ProductOption) {
    const existing = productLines.find(
      (line) => line.product_id === product.id,
    );
    if (existing)
      setProductLines(
        productLines.map((line) =>
          line.product_id === product.id
            ? { ...line, qty: String(Number(line.qty) + 1) }
            : line,
        ),
      );
    else
      setProductLines([
        ...productLines,
        {
          localId: newId(),
          product_id: product.id,
          name: product.name,
          qty: "1",
          unit_cost: "",
          thumb_path: product.thumb_path,
        },
      ]);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (receiveOrder) {
      if (!can("action.purchase_order.receive")) return;
      const local: FormError[] = [];
      const anyQty = kind === "products"
        ? productLines.some((l) => !l.notArrived && Number(l.qty) > 0)
        : phoneLines.some((l) => !l.notArrived);
      if (!anyQty) {
        local.push({ fieldId: "items", label: "البنود", message: "لازم تستلم صنف واحد على الأقل (أو أضف صنف زيادة)" });
      }
      if (!itemsReady(kind, productLines, phoneLines, true) && anyQty)
        local.push({ fieldId: "items", label: "البنود", message: "راجع الكميات والأسعار للبنود المستلمة" });
      if (local.length) { form.setErrors(local); form.focusFirst(); return; }
      setSaving(true);
      setMessage("");
      try {
        let convertItems: any[] = [];
        let extras: any = undefined;
        if (kind === "products") {
          const normal = productLines.filter((l) => !l.isExtra);
          const extraLines = productLines.filter((l) => l.isExtra && !l.notArrived && Number(l.qty) > 0);
          convertItems = normal.map((line) => ({
            order_item_id: line.order_item_id,
            qty_received: line.notArrived ? 0 : Number(line.qty || 0),
            ...((!line.notArrived && Number(line.qty || 0) > 0) ? { unit_cost: egpToPiasters(line.unit_cost) ?? -1 } : {}),
          }));
          if (extraLines.length > 0) {
            extras = { product_items: extraLines.map((l) => ({ product_id: l.product_id, qty_received: Number(l.qty), unit_cost: egpToPiasters(l.unit_cost) ?? -1 })), phone_items: [] };
          }
        } else {
          const normal = phoneLines.filter((l) => !l.isExtra);
          const extraLines = phoneLines.filter((l) => l.isExtra && !l.notArrived);
          const grouped = new Map<number, PhoneLine[]>();
          for (const line of normal) {
            if (line.notArrived) continue;
            const oid = line.order_item_id as number;
            const arr = grouped.get(oid) ?? [];
            arr.push(line);
            grouped.set(oid, arr);
          }
          // include order items that ended up with 0 received
          for (const it of receiveOrder.items) {
            if (!grouped.has(it.id)) grouped.set(it.id, []);
          }
          convertItems = Array.from(grouped.entries()).map(([order_item_id, lines]) => ({
            order_item_id,
            qty_received: lines.length,
            ...(lines.length > 0 ? {
              phones: lines.map((line) => ({
                unit_cost: egpToPiasters(line.unit_cost) ?? -1,
                phone: {
                  brand: line.brand,
                  model: line.model,
                  storage: line.storage,
                  color: line.color,
                  imei: line.imei,
                  imei2: line.imei2,
                  serial: line.serial,
                  condition: line.condition,
                  condition_notes: line.condition_notes,
                  sale_price: egpToPiasters(line.sale_price || "0") ?? -1,
                  min_sale_price: line.condition === "used" ? (egpToPiasters(line.min_sale_price || "0") ?? -1) : 0,
                },
              })),
            } : {}),
          }));
          if (extraLines.length > 0) {
            // group extras by device_model_id+description
            const g = new Map<string, { device_model_id: number; description: string; phones: any[] }>();
            for (const line of extraLines) {
              const key = `${line.device_model_id ?? 0}::${line.brand} ${line.model}`.trim();
              const cur = g.get(key) ?? { device_model_id: Number(line.device_model_id || 0), description: `${line.brand} ${line.model}`.trim() || "هاتف", phones: [] };
              cur.phones.push({
                unit_cost: egpToPiasters(line.unit_cost) ?? -1,
                phone: { brand: line.brand, model: line.model, storage: line.storage, color: line.color, imei: line.imei, imei2: line.imei2, serial: line.serial, condition: line.condition, condition_notes: line.condition_notes, sale_price: egpToPiasters(line.sale_price || "0") ?? -1, min_sale_price: line.condition === "used" ? (egpToPiasters(line.min_sale_price || "0") ?? -1) : 0 },
              });
              g.set(key, cur);
            }
            extras = { product_items: [], phone_items: Array.from(g.values()) };
          }
        }
        const result = await api<{ order: any; invoice: PurchaseDetail }>(`/purchase-orders/${receiveOrder.id}/convert`, {
          method: "POST",
          body: {
            request_id: receiveRequestId,
            invoice_date: date,
            notes,
            paid_now: paidNowPiasters,
            payments: paidNowPiasters > 0 && paymentPlan.splits.length ? paymentPlan.splits : undefined,
            items: convertItems,
            close_with_received: closeWithReceived,
            ...(extras ? { extras } : {}),
          },
        });
        onSaved(result.invoice as PurchaseDetail);
        setMessage("تم حفظ فاتورة الاستلام");
        toast.toast({ kind: "success", title: "تم استلام أمر الشراء", message: "تم تسجيل الفاتورة وتحديث الأمر." });
      } catch (e) {
        if (e instanceof ApiRequestError) {
          const list = serverErrorsToFormErrors(e, PURCHASE_SPECS);
          if (list.length) { form.setErrors(list); form.focusFirst(); return; }
        }
        const message = e instanceof ApiRequestError ? e.messageAr : "تعذر تحويل أمر الشراء";
        setMessage(message);
        toast.toast({ kind: "error", title: "تعذر الاستلام", message, persistent: true });
      } finally {
        setSaving(false);
      }
      return;
    }
    if (!canCreate) return;
    // Unified form validation: local rules + shared Zod rules; on errors, focus the first field and do not send.
    const local: FormError[] = [];
    if (source === "individual") {
      if (sellerName.trim().length < 2) local.push({ fieldId: "seller.name", label: "اسم البائع", message: "بيانات البائع ناقصة: الاسم مطلوب" });
      if (normalizeEgPhone(sellerPhone).length < 7) local.push({ fieldId: "seller.phone", label: "رقم التليفون", message: "بيانات البائع ناقصة: التليفون مطلوب" });
      if (!/^[23]\d{13}$/.test(sellerNid.trim())) local.push({ fieldId: "seller.national_id", label: "الرقم القومي", message: "بيانات البائع ناقصة: الرقم القومي (14 رقم) مطلوب" });
    } else if (newSupplier ? !supplierName.trim() : !supplierId) {
      local.push({ fieldId: "supplier_id", label: "المورد", message: "يجب اختيار المورد قبل اعتماد الفاتورة" });
    }
    if (!itemsReady(kind, productLines, phoneLines))
      local.push({ fieldId: "items", label: "البنود", message: "لازم تكون البنود متوفرة" });
    const errs = form.validate(PURCHASE_SPECS, null, { kind, source, date, supplierId, newSupplier, sellerName, sellerPhone, sellerNid }, local);
    if (errs.length) {
      form.focusFirst();
      return;
    }
    setSaving(true);
    setMessage("");
    const items =
      kind === "products"
        ? productLines.map((line) =>
            line.isNew
              ? {
                  kind: "new_product",
                  qty: Number(line.qty),
                  unit_cost: egpToPiasters(line.unit_cost) ?? -1,
                  product: {
                    name: line.name,
                    type: line.type ?? "accessory",
                    category_id: line.category_id ?? null,
                    sale_price: egpToPiasters(line.sale_price || "0") ?? -1,
                    barcode: line.barcode ?? "",
                  },
                }
              : {
                  kind: "product",
                  product_id: line.product_id,
                  qty: Number(line.qty),
                  unit_cost: egpToPiasters(line.unit_cost) ?? -1,
                },
          )
        : phoneLines.map((line) => ({
            kind: "phone",
            unit_cost: egpToPiasters(line.unit_cost) ?? -1,
            phone: {
              brand: line.brand,
              model: line.model,
              storage: line.storage,
              color: line.color,
              imei: line.imei,
              imei2: line.imei2,
              serial: line.serial,
              condition: source === "individual" ? "used" : line.condition,
              condition_notes: line.condition_notes,
              sale_price: egpToPiasters(line.sale_price || "0") ?? -1,
              min_sale_price:
                source === "individual" || line.condition === "used"
                  ? (egpToPiasters(line.min_sale_price || "0") ?? -1)
                  : 0,
            },
          }));
    try {
      const saved = await api<PurchaseDetail>("/purchases", {
        method: "POST",
        body: {
          request_id: newId(),
          kind,
          invoice_date: date,
          supplier_id:
            source === "individual" || newSupplier || !supplierId
              ? null
              : Number(supplierId),
          new_supplier:
            source !== "individual" && newSupplier
              ? { name: supplierName, phone: supplierPhone }
              : undefined,
          seller:
            source === "individual"
              ? {
                  name: sellerName.trim(),
                  phone: normalizeEgPhone(sellerPhone),
                  national_id: sellerNid.trim(),
                }
              : undefined,
          notes,
          items,
          paid_now: paidNowPiasters,
          payments: paidNowPiasters > 0 && paymentPlan.splits.length ? paymentPlan.splits : undefined,
        },
      });
      const warning = (
        saved as PurchaseDetail & {
          warning?: { code?: string; message_ar?: string } | null;
        }
      ).warning;
      // A4: the drawer is short — non-blocking toast; the owner unlocked → no toast.
      if (warning?.code === "DRAWER_LOW" && !isOwner)
        toast.toast({
          kind: "warning",
          title: "رصيد الدرج أقل من المبلغ",
          message:
            warning.message_ar ||
            "مبلغ أكبر من الرصيد في الدرج. أكمل العملية بعد سداد الدرج أولاً.",
        });
      const failedFiles: string[] = [];
      for (const file of files) {
        try {
          await apiUploadFile(`/purchases/${saved.id}/attachments`, file);
        } catch {
          failedFiles.push(file.name);
        }
      }
      if (failedFiles.length)
        toast.toast({
          kind: "warning",
          title: "تعذر رفع بعض المرفقات",
          message: `الفاتورة اتعتمدت. ارفع الملفات دي تاني من التفاصيل: ${failedFiles.join("، ")}`,
          persistent: true,
        });
      if (kind === "phones") {
        const failedPhotos: string[] = [];
        for (const line of phoneLines) {
          if (!line.files.length) continue;
          const phoneId = saved.items.find(
            (item) => item.phone_id && item.imei === line.imei.trim(),
          )?.phone_id;
          try {
            if (!phoneId) throw new Error("phone not found in saved invoice");
            await apiMultipartList(`/phones/${phoneId}/images`, line.files);
          } catch {
            failedPhotos.push(`${line.brand} ${line.model}`.trim() || line.imei);
          }
        }
        if (failedPhotos.length)
          toast.toast({
            kind: "warning",
            title: "تعذر رفع بعض صور الأجهزة",
            message: `الفاتورة اتعتمدت. ارفع الصور دي تاني من شاشة الهواتف: ${failedPhotos.join("، ")}`,
            persistent: true,
          });
      }
      onSaved(saved);
      setMessage("تم اعتماد فاتورة الشراء");
      toast.toast({
        kind: "success",
        title: "تم اعتماد المشتريات",
        message: "تم تحديث المخزون وخزينة المحل",
      });
    } catch (e) {
      if (e instanceof ApiRequestError) {
        const list = serverErrorsToFormErrors(e, PURCHASE_SPECS);
        if (list.length) {
          form.setErrors(list);
          form.focusFirst();
          return;
        }
      }
      const message =
        e instanceof ApiRequestError
          ? e.messageAr
          : "تعذر اعتماد فاتورة الشراء";
      setMessage(message);
      toast.toast({
        kind: "error",
        title: "تعذر اعتماد المشتريات",
        message,
        persistent: true,
      });
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card className="space-y-5">
      <form onSubmit={submit} className="space-y-5">
        <ErrorSummary form={form} />
        {receiveOrder && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <div className="font-bold">استلام أمر شراء #{receiveOrder.number} — {receiveOrder.supplier_name}</div>
            <div className="mt-1 text-emerald-800">اكتب سعر الوحدة والكمية المستلمة. الأصناف اللي ما وصلتش اترك كميتها 0.</div>
          </div>
        )}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="min-w-0 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {!receiveOrder && (
          <FormField id="kind" label="نوع الفاتورة" form={form}>
            <Select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as Kind);
                if (e.target.value !== "phones") setSource("supplier");
                setProductLines([]);
                setPhoneLines([]);
              }}
            >
              <option value="products">منتجات وقطع غيار</option>
              <option value="phones">هواتف</option>
            </Select>
          </FormField>
          )}
          {!receiveOrder && kind === "phones" && (
            <FormField id="source" label="مصدر الشراء" form={form}>
              <Select
                value={source}
                onChange={(e) =>
                  setSource(e.target.value as "supplier" | "individual")
                }
              >
                <option value="supplier">مورد</option>
                <option value="individual">فرد (هاتف مستعمل)</option>
              </Select>
            </FormField>
          )}
          <FormField id="date" label="تاريخ الفاتورة" form={form}>
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </FormField>
          {!receiveOrder && (<div className={source === "individual" ? "hidden" : "space-y-2"}>
            <FormField id="supplier_id" label="المورد" form={form}>
              <Select
                value={newSupplier ? "" : supplierId}
                disabled={newSupplier}
                onChange={(e) => setSupplierId(e.target.value)}
              >
                <option value="">اختر المورد</option>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={newSupplier}
                onChange={(e) => setNewSupplier(e.target.checked)}
              />{" "}
              مورد جديد
            </label>
          </div>)}
        {receiveOrder && (
          <div className="md:col-span-2">
            <Field label="المورد"><div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800">{receiveOrder.supplier_name}</div></Field>
          </div>
        )}
        {!receiveOrder && source !== "individual" && !newSupplier && suppliers.length === 0 && (
          <div className="text-sm text-amber-700">
            لا يوجد موردين، فعّل خيار "مورد جديد" وأضف مورد.
          </div>
        )}
        {!receiveOrder && source !== "individual" && newSupplier && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 rounded-xl bg-slate-50 p-4">
            <FormField id="new_supplier" label="اسم المورد" form={form}>
              <Input
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
              />
            </FormField>
            <FormField id="new_supplier_phone" label="هاتف المورد" form={form} action={<WhatsAppAction value={supplierPhone} />}>
              <Input
                dir="ltr"
                inputMode="tel"
                value={supplierPhone}
                onChange={(e) => setSupplierPhone(e.target.value)}
              />
            </FormField>
          </div>
        )}
        {!receiveOrder && source === "individual" && (
          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-4">
            <div className="font-semibold">بيانات البائع (فرد)</div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <FormField id="seller.phone" label="رقم التليفون" form={form} action={<WhatsAppAction value={sellerPhone} />}>
                <Input
                  dir="ltr"
                  inputMode="tel"
                  value={sellerPhone}
                  onChange={(e) => setSellerPhone(e.target.value)}
                />
              </FormField>
              <FormField id="seller.name" label="اسم البائع" form={form}>
                <Input
                  minLength={2}
                  value={sellerName}
                  onChange={(e) => setSellerName(e.target.value)}
                />
              </FormField>
              <FormField id="seller.national_id" label="الرقم القومي (14 رقم)" form={form}>
                <Input
                  dir="ltr"
                  inputMode="numeric"
                  maxLength={14}
                  value={sellerNid}
                  onChange={(e) => setSellerNid(toWesternDigits(e.target.value))}
                />
              </FormField>
            </div>
            {sellerHistory?.found && (
              <div className="text-sm text-emerald-800">
                اشتريت منه قبل كده {sellerHistory.invoices.length} مرة، آخر
                فاتورة #{sellerHistory.invoices[0]?.number} بتاريخ{" "}
                {sellerHistory.invoices[0]?.invoice_date}
              </div>
            )}
            <div className="text-xs text-slate-500">
              بيانات البائع بتتحفظ على الفاتورة ويشوفها المالك فقط. ارفع صورة
              البطاقة والإيصال الموقّع من "مرفقات الفاتورة" تحت.
            </div>
          </div>
        )}
        </div>
        {receiveOrder && kind === "products" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold">أصناف الأمر</div>
              <Button type="button" variant="ghost" onClick={() => setShowReceiveAddProduct((v) => !v)}>+ أضف صنف</Button>
            </div>
            {showReceiveAddProduct && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <Field label="بحث عن منتج لإضافته (زيادة)">
                  <Input value={productSearch} onChange={(e) => setProductSearch(e.target.value)} placeholder="اكتب اسم المنتج أو الباركود" />
                </Field>
                <div className="max-h-48 overflow-auto divide-y rounded-lg border border-slate-200 bg-white">
                  {products.map((p) => (
                    <button type="button" key={p.id} className="flex w-full items-center justify-between px-3 py-2 text-right text-sm hover:bg-blue-50"
                      onClick={() => {
                        setProductLines((prev) => [...prev, { localId: newId(), product_id: p.id, name: p.name, qty: "1", unit_cost: "", isExtra: true, notArrived: false } as any]);
                        setShowReceiveAddProduct(false);
                        setProductSearch("");
                      }}>
                      <span>{p.name}</span><span className="text-xs text-slate-500">الرصيد: {p.current_qty}</span>
                    </button>
                  ))}
                  {products.length === 0 && <div className="px-3 py-2 text-sm text-slate-500">لا نتائج</div>}
                </div>
              </div>
            )}
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-right text-slate-600">
                    <th className="p-3">المنتج</th>
                    <th className="p-3">مطلوب</th>
                    <th className="p-3">مستلم قبل كده</th>
                    <th className="p-3">متبقي</th>
                    <th className="p-3">وصل دلوقتي</th>
                    <th className="p-3">سعر الوحدة (ج.م)</th>
                    <th className="p-3">إجراء</th>
                  </tr>
                </thead>
                <tbody>
                  {productLines.map((line) => (
                    <tr className={`border-t ${line.notArrived ? "opacity-50 bg-slate-50" : ""}`} key={line.localId}>
                      <td className="p-3 font-medium text-slate-900">
                        {line.name}
                        {line.isExtra && <span className="mr-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">زيادة</span>}
                        {line.notArrived && <span className="mr-2 text-xs text-slate-500">(ما جاش)</span>}
                      </td>
                      <td className="p-3 text-slate-700">{line.isExtra ? "—" : formatCount(line.qty_ordered ?? 0)}</td>
                      <td className="p-3 text-slate-700">{line.isExtra ? "—" : formatCount(line.qty_received_before ?? 0)}</td>
                      <td className="p-3 text-slate-700">{line.isExtra ? "—" : formatCount(line.max_qty ?? 0)}</td>
                      <td className="p-3">
                        <Input type="number" min={0} step={1} value={line.notArrived ? "0" : line.qty} disabled={line.notArrived}
                          onChange={(e) => setProductLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, qty: e.target.value, notArrived: false } : l))} />
                      </td>
                      <td className="p-3">
                        <Input type="number" min="0" step="0.01" inputMode="decimal" value={line.unit_cost} disabled={line.notArrived || (!line.isExtra && Number(line.notArrived ? 0 : line.qty) === 0)}
                          onChange={(e) => setProductLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, unit_cost: e.target.value } : l))} />
                      </td>
                      <td className="p-3">
                        {line.isExtra ? (
                          <button type="button" className="text-sm font-semibold text-red-700 underline underline-offset-2" onClick={() => setProductLines((prev) => prev.filter((l) => l.localId !== line.localId))}>حذف</button>
                        ) : line.notArrived ? (
                          <button type="button" className="text-sm font-semibold text-blue-700 underline underline-offset-2" onClick={() => setProductLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, notArrived: false, qty: String(l.max_qty ?? 0) } : l))}>رجّعه</button>
                        ) : (
                          <button type="button" className="text-sm font-semibold text-slate-700 underline underline-offset-2" onClick={() => setProductLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, notArrived: true, qty: "0" } : l))}>ما جاش</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : receiveOrder && kind === "phones" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold">هواتف الطلب (املأ بيانات المستلم)</div>
              <Button type="button" variant="ghost" onClick={() => { setShowReceiveAddPhone((v)=>!v); setReceiveExtraPhoneModel(""); setReceiveExtraPhoneModelLabel(null); }}>+ أضف هاتف (زيادة)</Button>
            </div>
            {showReceiveAddPhone && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
                <div className="text-sm font-semibold text-amber-900">إضافة هاتف زيادة (اختر الموديل من القائمة)</div>
                <DeviceModelPicker
                  id="receive-extra-phone-model"
                  label="موديل الهاتف"
                  value={receiveExtraPhoneModel}
                  selectedLabel={receiveExtraPhoneModelLabel}
                  onChangeText={(next) => { setReceiveExtraPhoneModel(next); if (receiveExtraPhoneModelLabel && next.trim() !== receiveExtraPhoneModelLabel.trim()) setReceiveExtraPhoneModelLabel(null); }}
                  onPick={(m) => {
                    setPhoneLines((prev) => [...prev, { localId: newId(), brand: m.brand, model: m.model, storage: "", color: "", imei: "", imei2: "", serial: "", condition: "new", condition_notes: "", unit_cost: "", sale_price: "0", min_sale_price: "0", files: [], isExtra: true, notArrived: false, device_model_id: m.model_id } as any]);
                    setShowReceiveAddPhone(false);
                    setReceiveExtraPhoneModel("");
                    setReceiveExtraPhoneModelLabel(null);
                  }}
                />
              </div>
            )}
            {phoneLines.length === 0 && <div className="text-sm text-slate-500">لا توجد وحدات للاستلام.</div>}
            {phoneLines.map((line, idx) => (
              <div key={line.localId} className={`rounded-xl border border-slate-200 p-4 space-y-3 ${line.notArrived ? "opacity-50 bg-slate-50" : ""}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-slate-800">
                    هاتف #{idx + 1} — {line.brand} {line.model}
                    {line.isExtra ? <span className="mr-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">زيادة</span> : null}
                    {line.notArrived ? <span className="mr-2 text-xs text-slate-500">(ما جاش)</span> : null}
                  </div>
                  <div className="flex items-center gap-3">
                    {!line.isExtra && (line.notArrived ? (
                      <button type="button" className="text-sm font-semibold text-blue-700 underline underline-offset-2" onClick={() => setPhoneLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, notArrived: false } : l))}>رجّعه</button>
                    ) : (
                      <button type="button" className="text-sm font-semibold text-slate-700 underline underline-offset-2" onClick={() => setPhoneLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, notArrived: true } : l))}>ما جاش</button>
                    ))}
                    {line.isExtra && <button type="button" className="text-sm font-semibold text-red-700 underline underline-offset-2" onClick={() => setPhoneLines((prev) => prev.filter((l) => l.localId !== line.localId))}>حذف</button>}
                  </div>
                </div>
                {!line.notArrived && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <Field label="الماركة"><Input value={line.brand} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, brand:e.target.value}:l))} /></Field>
                  <Field label="الموديل"><Input value={line.model} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, model:e.target.value}:l))} /></Field>
                  <Field label="IMEI"><Input dir="ltr" value={line.imei} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, imei: toWesternDigits(e.target.value)}:l))} /></Field>
                  <Field label="IMEI 2"><Input dir="ltr" value={line.imei2} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, imei2: toWesternDigits(e.target.value)}:l))} /></Field>
                  <Field label="اللون"><Input value={line.color} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, color:e.target.value}:l))} /></Field>
                  <Field label="السعة"><Input value={line.storage} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, storage:e.target.value}:l))} /></Field>
                  <Field label="سيريال"><Input dir="ltr" value={line.serial} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, serial:e.target.value}:l))} /></Field>
                  <Field label="الحالة">
                    <Select value={line.condition} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, condition: e.target.value as "new"|"used"}:l))}>
                      <option value="new">جديد</option>
                      <option value="used">مستعمل</option>
                    </Select>
                  </Field>
                  <Field label="سعر الشراء (ج.م)"><Input type="number" min="0" step="0.01" inputMode="decimal" value={line.unit_cost} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, unit_cost:e.target.value}:l))} /></Field>
                  <Field label="سعر البيع (ج.م)"><Input type="number" min="0" step="0.01" inputMode="decimal" value={line.sale_price} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, sale_price:e.target.value}:l))} /></Field>
                  {line.condition === "used" && (
                    <>
                      <Field label="أقل سعر بيع (ج.م)"><Input type="number" min="0" step="0.01" inputMode="decimal" value={line.min_sale_price} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, min_sale_price:e.target.value}:l))} /></Field>
                      <Field label="ملاحظات الحالة"><Input value={line.condition_notes} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, condition_notes:e.target.value}:l))} /></Field>
                    </>
                  )}
                </div>
                )}
              </div>
            ))}
          </div>
        ) : kind === "products" ? (
          <ProductLines
            products={products}
            search={productSearch}
            setSearch={setProductSearch}
            lines={productLines}
            setLines={setProductLines}
            add={addProduct}
            categories={categories}
          />
        ) : (
          <PhoneLines
            lines={phoneLines}
            setLines={setPhoneLines}
            individual={source === "individual"}
          />
        )}
        {!receiveOrder && (<div className="space-y-2 rounded-xl border border-slate-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-semibold">مرفقات الفاتورة</div>
              <div className="text-xs text-slate-500">
                صور أو ملفات PDF - حتى 5 ملفات و10 ميجا للملف. تُحفظ ويراها المالك فقط.
              </div>
            </div>
            <label className="cursor-pointer rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50">
              إضافة ملفات
              <input
                type="file"
                multiple
                className="hidden"
                disabled={saving}
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  const next = [...files];
                  let err = "";
                  for (const f of picked) {
                    if (f.size > MAX_ATTACHMENT_BYTES) {
                      err = `الملف ${f.name} أكبر من 10 ميجا`;
                      continue;
                    }
                    if (next.length >= 5) {
                      err = "الحد الأقصى 5 مرفقات";
                      break;
                    }
                    next.push(f);
                  }
                  setFiles(next);
                  setFileError(err);
                }}
              />
            </label>
          </div>
          {fileError && <div className="text-sm text-red-700">{fileError}</div>}
          {files.length > 0 && (
            <ul className="divide-y rounded-xl border border-slate-200">
              {files.map((f, i) => (
                <li
                  key={`${f.name}-${i}`}
                  className="flex items-center justify-between gap-2 p-2 text-sm"
                >
                  <span>
                    {f.name}{" "}
                    <span className="text-xs text-slate-500">
                      ({(f.size / 1024).toFixed(0)} كيلوبايت)
                    </span>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-9 px-3"
                    disabled={saving}
                    onClick={() => {
                      setFiles(files.filter((_, idx) => idx !== i));
                      setFileError("");
                    }}
                  >
                    إزالة
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>)}
        {receiveOrder && (
          <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
            <input type="checkbox" checked={closeWithReceived} onChange={(e) => setCloseWithReceived(e.target.checked)} />
            اقفل الطلب بالمستلم فقط
            <span className="text-slate-500">(المتبقي لن يُستكمل في هذا الطلب)</span>
          </label>
        )}
        <Field label="ملاحظات">
          <textarea
            className="w-full rounded-xl border border-slate-200 px-3 py-2 min-h-24"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>
        </div>
        <aside className="space-y-4 lg:sticky lg:top-24 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto">
        <div className="rounded-xl bg-blue-50 border border-blue-100 p-4 space-y-3">
          <div className="flex justify-between text-lg font-bold text-blue-800 border-b border-blue-200 pb-2">
            <span>إجمالي الفاتورة</span>
            <strong>{<Money value={total} />}</strong>
          </div>
          {taxEnabled && (
            <div className="flex justify-between">
              <span>الضريبة</span>
              <strong>{<Money value={tax} />}</strong>
            </div>
          )}
          <div className="space-y-2">
            <span className="block">المدفوع الآن</span>
            <Input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              dir="ltr"
              className="w-full"
              disabled={isIndividual}
              value={isIndividual ? formatAmount(total) : paidNowStr}
              placeholder={formatAmount(total)}
              onChange={(e) => setPaidNowStr(e.target.value)}
            />
            {!isIndividual && (
              <div className="flex gap-2">
                <Button type="button" variant="ghost" className="h-9 flex-1 px-3" onClick={() => setPaidNowStr("")}>
                  دفع كامل
                </Button>
                <Button type="button" variant="ghost" className="h-9 flex-1 px-3" onClick={() => setPaidNowStr("0")}>
                  آجل
                </Button>
              </div>
            )}
          </div>
          {paidNowPiasters > 0 && (
            <PaymentPanel
              total={paidNowPiasters}
              methods={paymentMethods}
              rows={payRows}
              setRows={setPayRows}
              normal
              selectedMethod={selectedMethod}
              onSelectMethod={onSelectMethod}
              onMethodUsed={onMethodUsed}
              methodsLoading={methodsLoading}
              methodsError={methodsError}
            />
          )}
          {!isIndividual && (
            <div className="flex justify-between border-t border-blue-200 pt-2">
              <span>الباقي للمورد</span>
              <strong className="ltr-num text-amber-700">{<Money value={debtPiasters} />}</strong>
            </div>
          )}
        </div>
        <div>
          {message && (
            <div className="mt-2 text-sm text-slate-700">{message}</div>
          )}
        </div>
        {((receiveOrder && can("action.purchase_order.receive")) || (!receiveOrder && canCreate)) && (
          <Button
            type="submit"
            variant="success"
            className="w-full"
            disabled={saving}
          >
            {saving ? (receiveOrder ? "جارٍ حفظ الاستلام…" : "جاري الاعتماد…") : (receiveOrder ? "حفظ الاستلام" : "اعتماد فاتورة الشراء")}
          </Button>
        )}
        </aside>
        </div>
      </form>
    </Card>
  );
}

function itemsReady(kind: Kind, products: ProductLine[], phones: PhoneLine[], receiveMode = false) {
  if (receiveMode) {
    if (kind === "products") {
      const anyReceived = products.some((l) => !l.notArrived && Number(l.qty) > 0);
      if (!anyReceived) return false;
      return products.every((line) => {
        const qty = line.notArrived ? 0 : Number(line.qty);
        if (!Number.isInteger(qty) || qty < 0) return false;
        if (!line.isExtra && line.max_qty != null && qty > line.max_qty && false) return false; // over-receive allowed (server enforces perm)
        if (qty > 0 && (egpToPiasters(line.unit_cost) ?? 0) <= 0) return false;
        if (line.isExtra && qty > 0 && !line.product_id) return false;
        return true;
      });
    }
    // phones: each line is one received phone; notArrived lines are ignored
    const active = phones.filter((l) => !l.notArrived);
    if (active.length === 0) return false;
    return active.every((line) =>
      line.brand.trim() && line.model.trim() && line.imei.trim() && (egpToPiasters(line.unit_cost) ?? 0) > 0 &&
      (line.condition !== "used" || (line.condition_notes.trim().length > 0 && (egpToPiasters(line.min_sale_price) ?? 0) > 0 && (egpToPiasters(line.min_sale_price) ?? 0) <= (egpToPiasters(line.sale_price || "0") ?? 0)))
    );
  }
  return kind === "products"
    ? products.length > 0 &&
        products.every(
          (line) =>
            (!line.isNew ||
              (line.name.trim().length > 0 &&
                egpToPiasters(line.sale_price || "0") !== null)) &&
            Number(line.qty) > 0 &&
            Number.isSafeInteger(Number(line.qty)) &&
            (egpToPiasters(line.unit_cost) ?? 0) > 0,
        )
    : phones.length > 0 &&
        phones.every(
          (line) =>
            line.brand.trim() &&
            line.model.trim() &&
            line.imei.trim() &&
            (egpToPiasters(line.unit_cost) ?? 0) > 0 &&
            (line.condition !== "used" ||
              (line.condition_notes.trim().length > 0 &&
                (egpToPiasters(line.min_sale_price) ?? 0) > 0 &&
                (egpToPiasters(line.min_sale_price) ?? 0) <=
                  (egpToPiasters(line.sale_price || "0") ?? 0))),
        );
}

type NewProductDraft = {
  name: string;
  type: "accessory" | "spare_part";
  category_id: string;
  sale_price: string;
  barcode: string;
};
const emptyDraft = (): NewProductDraft => ({
  name: "",
  type: "accessory",
  category_id: "",
  sale_price: "",
  barcode: "",
});

function ProductLines({
  products,
  search,
  setSearch,
  lines,
  setLines,
  add,
  categories,
}: {
  products: ProductOption[];
  search: string;
  setSearch: (v: string) => void;
  lines: ProductLine[];
  setLines: (v: ProductLine[]) => void;
  add: (p: ProductOption) => void;
  categories: Category[];
}) {
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<NewProductDraft>(emptyDraft());
  const [draftError, setDraftError] = useState("");

  function openCreate() {
    const text = search.trim();
    const looksLikeBarcode = /^\d{6,}$/.test(text);
    setDraft({
      ...emptyDraft(),
      name: looksLikeBarcode ? "" : text,
      barcode: looksLikeBarcode ? text : "",
    });
    setDraftError("");
    setCreating(true);
  }

  function confirmCreate() {
    const name = draft.name.trim();
    const barcode = draft.barcode.trim();
    if (!name) {
      setDraftError("اسم المنتج مطلوب");
      return;
    }
    if (egpToPiasters(draft.sale_price || "0") === null) {
      setDraftError("سعر البيع غير صحيح");
      return;
    }
    if (barcode && lines.some((l) => l.isNew && l.barcode === barcode)) {
      setDraftError("الباركود ده مضاف في نفس الفاتورة");
      return;
    }
    setLines([
      ...lines,
      {
        localId: newId(),
        product_id: 0,
        isNew: true,
        name,
        type: draft.type,
        category_id: draft.category_id ? Number(draft.category_id) : null,
        sale_price: draft.sale_price,
        barcode,
        qty: "1",
        unit_cost: "",
      },
    ]);
    setCreating(false);
    setSearch("");
  }

  // Barcode scanners type the code and press Enter: add the exact match,
  // or offer to create a new product when nothing matches a scanned code.
  async function handleSearchEnter() {
    const q = search.trim();
    if (!q) return;
    try {
      const result = await api<Page<ProductOption>>(
        `/products?page=1&page_size=5&active=1&search=${encodeURIComponent(q)}`,
      );
      const exact = result.items.find((p) => p.barcode === q || p.sku === q);
      if (exact) {
        add(exact);
        setSearch("");
        return;
      }
      if (result.items.length === 0 && /^\d{6,}$/.test(q)) openCreate();
    } catch {
      // the list below already shows the failure state; nothing else to do
    }
  }

  return (
    <div className="space-y-3">
      <Field label="بحث واختيار منتج">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault(); // never submit the whole invoice from the search box
              void handleSearchEnter();
            }
          }}
          placeholder="اكتب اسم المنتج أو الكود، أو امسح الباركود"
        />
      </Field>
      {search && !creating && (
        <div className="divide-y overflow-hidden rounded-xl border border-slate-200">
          {products.length ? (
            products.map((product) => (
              <button
                type="button"
                className="flex w-full items-center gap-3 p-3 text-right transition hover:bg-blue-50"
                key={product.id}
                onClick={() => add(product)}
              >
                <ProductThumbnail product={product} />
                <span>
                  {product.name}
                  <span className="block text-xs text-slate-500">
                    الرصيد الحالي: {product.current_qty}
                  </span>
                </span>
              </button>
            ))
          ) : (
            <div className="p-3 text-slate-500">لا توجد نتائج</div>
          )}
          <button
            type="button"
            className="flex w-full items-center gap-2 bg-emerald-50 p-3 text-right font-semibold text-emerald-800 transition hover:bg-emerald-100"
            onClick={openCreate}
          >
            ＋ إضافة "{search.trim()}" كمنتج جديد
          </button>
        </div>
      )}
      {creating && (
        <div
          className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4"
          onKeyDown={(e) => {
            // Enter inside the mini form confirms it; it must not submit the invoice.
            if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
              e.preventDefault();
              confirmCreate();
            }
          }}
        >
          <div className="font-semibold">
            منتج جديد (بيتسجل مع الفاتورة، ولو الفاتورة فشلت مش هيتسجل)
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Field label="اسم المنتج *">
              <Input
                autoFocus
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </Field>
            <Field label="النوع">
              <Select
                value={draft.type}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    type: e.target.value as NewProductDraft["type"],
                  })
                }
              >
                <option value="accessory">إكسسوار</option>
                <option value="spare_part">قطعة غيار</option>
              </Select>
            </Field>
            <Field label="التصنيف">
              <Select
                value={draft.category_id}
                onChange={(e) =>
                  setDraft({ ...draft, category_id: e.target.value })
                }
              >
                <option value="">بدون تصنيف</option>
                {categories
                  .filter((c) => c.is_active !== 0)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="سعر البيع بالجنيه">
              <Input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={draft.sale_price}
                onChange={(e) =>
                  setDraft({ ...draft, sale_price: e.target.value })
                }
              />
            </Field>
            <Field label="الباركود (اختياري)">
              <Input
                value={draft.barcode}
                onChange={(e) =>
                  setDraft({ ...draft, barcode: e.target.value })
                }
              />
            </Field>
          </div>
          {draftError && <div className="text-sm text-red-700">{draftError}</div>}
          <div className="flex gap-2">
            <Button type="button" variant="success" onClick={confirmCreate}>
              إضافة للفاتورة
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setCreating(false)}
            >
              إلغاء
            </Button>
          </div>
        </div>
      )}
      {lines.length ? (
        <Table>
          <thead>
            <tr>
              <th className="p-3">المنتج</th>
              <th className="p-3">الكمية</th>
              <th className="p-3">تكلفة الوحدة بالجنيه</th>
              <th className="p-3">الإجمالي</th>
              <th className="p-3">إجراء</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr className="border-t" key={line.localId}>
                <td className="p-3">
                  <div className="flex items-center gap-3">
                    <ProductThumbnail
                      product={{
                        id: line.product_id,
                        name: line.name,
                        thumb_path: line.thumb_path,
                      }}
                    />
                    <span>
                      {line.name}
                      {line.isNew && (
                        <span className="mr-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                          جديد
                        </span>
                      )}
                      {line.isNew && (
                        <span className="block text-xs text-slate-500">
                          سعر البيع:{" "}
                          {<Money value={egpToPiasters(line.sale_price || "0") ?? 0} />}
                          {line.barcode ? ` · باركود: ${line.barcode}` : ""}
                        </span>
                      )}
                    </span>
                  </div>
                </td>
                <td className="p-3">
                  <Input
                    type="number"
                    min="1"
                    step="1"
                    value={line.qty}
                    onChange={(e) =>
                      setLines(
                        lines.map((item) =>
                          item.localId === line.localId
                            ? { ...item, qty: e.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                </td>
                <td className="p-3">
                  <Input
                    type="number"
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    value={line.unit_cost}
                    onChange={(e) =>
                      setLines(
                        lines.map((item) =>
                          item.localId === line.localId
                            ? { ...item, unit_cost: e.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                </td>
                <td className="p-3">
                  {<Money
                    value={Number(line.qty || 0) * (egpToPiasters(line.unit_cost) ?? 0)}
                  />}
                </td>
                <td className="p-3">
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-9 px-3"
                    onClick={() =>
                      setLines(
                        lines.filter((item) => item.localId !== line.localId),
                      )
                    }
                  >
                    حذف
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <div className="py-6 text-center text-slate-500">
          أضف صنفًا واحدًا على الأقل
        </div>
      )}
    </div>
  );
}

function ProductThumbnail({
  product,
}: {
  product: { id: number; name: string; thumb_path?: string | null };
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    if (product.thumb_path)
      void apiBlob(`/products/${product.id}/image?variant=thumb`)
        .then((blob) => {
          objectUrl = URL.createObjectURL(blob);
          if (active) setSrc(objectUrl);
        })
        .catch(() => undefined);
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [product.id, product.thumb_path]);
  return (
    <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
      {src ? (
        <img src={src} alt="" className="h-full w-full object-cover" />
      ) : (
        <span className="text-xs text-slate-300" aria-label="لا توجد صورة">
          صورة
        </span>
      )}
    </div>
  );
}

const MAX_PHONE_PHOTOS = 5;
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

function PhonePhotos({
  files,
  onChange,
}: {
  files: File[];
  onChange: (files: File[]) => void;
}) {
  const [urls, setUrls] = useState<string[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const next = files.map((file) => URL.createObjectURL(file));
    setUrls(next);
    return () => next.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);
  return (
    <Field label={`صور الهاتف (اختياري، حتى ${MAX_PHONE_PHOTOS})`}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-10 cursor-pointer items-center rounded-xl bg-white px-4 text-sm font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-100">
          إضافة صور
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={files.length >= MAX_PHONE_PHOTOS}
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = "";
              const valid = picked.filter(
                (f) => PHOTO_TYPES.includes(f.type) && f.size <= PHOTO_MAX_BYTES,
              );
              const room = MAX_PHONE_PHOTOS - files.length;
              const next = valid.slice(0, room);
              setError(
                valid.length < picked.length
                  ? "تم تجاهل بعض الملفات: المسموح JPG أو PNG أو WebP بحد أقصى 5 ميجا"
                  : valid.length > room
                    ? `الحد الأقصى ${MAX_PHONE_PHOTOS} صور`
                    : "",
              );
              if (next.length) onChange([...files, ...next]);
            }}
          />
        </label>
        {urls.map((url, i) => (
          <span key={url} className="relative">
            <img
              src={url}
              alt=""
              className="h-10 w-12 rounded-lg border border-slate-200 object-cover"
            />
            <button
              type="button"
              aria-label="حذف الصورة"
              className="absolute -top-1 -right-1 grid h-4 w-4 place-items-center rounded-full bg-red-500 text-xs leading-none text-white hover:bg-red-600"
              onClick={() => onChange(files.filter((_, index) => index !== i))}
            >
              ×
            </button>
          </span>
        ))}
        {error && <span className="text-xs text-red-600">{error}</span>}
      </div>
    </Field>
  );
}

function PhoneLines({
  lines,
  setLines,
  individual,
}: {
  lines: PhoneLine[];
  setLines: (v: PhoneLine[]) => void;
  individual: boolean;
}) {
  const [phoneModelSelectedLabels, setPhoneModelSelectedLabels] = useState<Record<string, string | null>>({});
  useEffect(() => {
    if (individual && lines.some((l) => l.condition !== "used"))
      setLines(lines.map((l) => ({ ...l, condition: "used" as const })));
  }, [individual, lines]);
  const empty = (): PhoneLine => ({
    localId: newId(),
    brand: "",
    model: "",
    storage: "",
    color: "",
    imei: "",
    imei2: "",
    serial: "",
    condition: individual ? "used" : "new",
    condition_notes: "",
    unit_cost: "",
    sale_price: "",
    min_sale_price: "",
    files: [],
  });
  return (
    <div className="space-y-3">
      {lines.map((line, index) => (
        <Card className="bg-slate-50" key={line.localId}>
          <div className="flex justify-between mb-3">
            <strong>هاتف {index + 1}</strong>
            <Button
              type="button"
              variant="ghost"
              className="h-9 px-3"
              onClick={() =>
                setLines(lines.filter((item) => item.localId !== line.localId))
              }
            >
              حذف
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <Field label="العلامة">
              <Input
                required
                value={line.brand}
                onChange={(e) =>
                  setLines(
                    lines.map((item) =>
                      item.localId === line.localId
                        ? { ...item, brand: e.target.value }
                        : item,
                    ),
                  )
                }
              />
            </Field>
            <DeviceModelPicker
              id={`purchase-phone-model-${line.localId}`}
              label="الموديل"
              value={line.model}
              selectedLabel={phoneModelSelectedLabels[line.localId] ?? null}
              onChangeText={(next) => {
                const selected = phoneModelSelectedLabels[line.localId] ?? null;
                const same = selected != null && next.trim() === selected.trim();
                if (!same) {
                  setPhoneModelSelectedLabels((prev) => ({ ...prev, [line.localId]: null }));
                }
                setLines(
                  lines.map((item) =>
                    item.localId === line.localId ? { ...item, model: next } : item,
                  ),
                );
              }}
              onPick={(item) => {
                const brand = (item.brand || "").trim();
                const model = (item.model || "").trim() || item.label;
                setPhoneModelSelectedLabels((prev) => ({ ...prev, [line.localId]: model }));
                setLines(
                  lines.map((it) =>
                    it.localId === line.localId
                      ? { ...it, brand: brand || it.brand, model }
                      : it,
                  ),
                );
              }}
            />
            <Field label="السعة">
              <Input
                value={line.storage}
                onChange={(e) =>
                  setLines(
                    lines.map((item) =>
                      item.localId === line.localId
                        ? { ...item, storage: e.target.value }
                        : item,
                    ),
                  )
                }
              />
            </Field>
            <Field label="اللون">
              <Input
                value={line.color}
                onChange={(e) =>
                  setLines(
                    lines.map((item) =>
                      item.localId === line.localId
                        ? { ...item, color: e.target.value }
                        : item,
                    ),
                  )
                }
              />
            </Field>
            <Field label="IMEI">
              <Input
                required
                inputMode="numeric"
                value={line.imei}
                onChange={(e) =>
                  setLines(
                    lines.map((item) =>
                      item.localId === line.localId
                        ? { ...item, imei: toWesternDigits(e.target.value) }
                        : item,
                    ),
                  )
                }
              />
            </Field>
            <Field label="IMEI 2">
              <Input
                inputMode="numeric"
                value={line.imei2}
                onChange={(e) =>
                  setLines(
                    lines.map((item) =>
                      item.localId === line.localId
                        ? { ...item, imei2: toWesternDigits(e.target.value) }
                        : item,
                    ),
                  )
                }
              />
            </Field>
            <Field label="الحالة">
              <Select
                disabled={individual}
                value={line.condition}
                onChange={(e) =>
                  setLines(
                    lines.map((item) =>
                      item.localId === line.localId
                        ? {
                            ...item,
                            condition: e.target.value as "new" | "used",
                          }
                        : item,
                    ),
                  )
                }
              >
                <option value="new">جديد</option>
                <option value="used">مستعمل</option>
              </Select>
            </Field>
            <Field label="ملاحظات الحالة">
              <Input
                required={line.condition === "used"}
                placeholder={
                  line.condition === "used"
                    ? "البطارية، الخدوش، القطع المتغيّرة"
                    : undefined
                }
                value={line.condition_notes}
                onChange={(e) =>
                  setLines(
                    lines.map((item) =>
                      item.localId === line.localId
                        ? { ...item, condition_notes: e.target.value }
                        : item,
                    ),
                  )
                }
              />
            </Field>
            <Field label="التكلفة بالجنيه">
              <Input
                required
                type="number"
                min="0.01"
                step="0.01"
                inputMode="decimal"
                value={line.unit_cost}
                onChange={(e) =>
                  setLines(
                    lines.map((item) =>
                      item.localId === line.localId
                        ? { ...item, unit_cost: e.target.value }
                        : item,
                    ),
                  )
                }
              />
            </Field>
            <Field label="سعر البيع بالجنيه">
              <Input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={line.sale_price}
                onChange={(e) =>
                  setLines(
                    lines.map((item) =>
                      item.localId === line.localId
                        ? { ...item, sale_price: e.target.value }
                        : item,
                    ),
                  )
                }
              />
            </Field>
            <Field label="السيريال">
              <Input
                value={line.serial}
                onChange={(e) =>
                  setLines(
                    lines.map((item) =>
                      item.localId === line.localId
                        ? { ...item, serial: e.target.value }
                        : item,
                    ),
                  )
                }
              />
            </Field>
            {line.condition === "used" && (
              <Field label="الحد الأدنى للبيع بالجنيه">
                <Input
                  required
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  value={line.min_sale_price}
                  onChange={(e) =>
                    setLines(
                      lines.map((item) =>
                        item.localId === line.localId
                          ? { ...item, min_sale_price: e.target.value }
                          : item,
                      ),
                    )
                  }
                />
              </Field>
            )}
            <div className="col-span-full">
              <PhonePhotos
                files={line.files}
                onChange={(files) =>
                  setLines(
                    lines.map((item) =>
                      item.localId === line.localId ? { ...item, files } : item,
                    ),
                  )
                }
              />
            </div>
          </div>
        </Card>
      ))}
      <Button
        type="button"
        variant="ghost"
        onClick={() => setLines([...lines, empty()])}
      >
        إضافة هاتف
      </Button>
      {!lines.length && (
        <div className="py-6 text-center text-slate-500">
          أضف هاتفًا واحدًا على الأقل
        </div>
      )}
    </div>
  );
}

function PurchaseList({
  data,
  loading,
  search,
  setSearch,
  suppliers,
  supplierId,
  setSupplierId,
  kindFilter,
  setKindFilter,
  statusFilter,
  setStatusFilter,
  dateFrom,
  setDateFrom,
  dateTo,
  setDateTo,
  page,
  setPage,
  openDetail,
}: {
  data: (Page<Purchase> & { has_unposted?: boolean }) | null;
  loading: boolean;
  search: string;
  setSearch: (v: string) => void;
  suppliers: Supplier[];
  supplierId: string;
  setSupplierId: (v: string) => void;
  kindFilter: string;
  setKindFilter: (v: string) => void;
  statusFilter: string;
  setStatusFilter: (v: string) => void;
  dateFrom: string;
  setDateFrom: (v: string) => void;
  dateTo: string;
  setDateTo: (v: string) => void;
  page: number;
  setPage: (v: number) => void;
  openDetail: (id: number) => Promise<void>;
}) {
  const showStatus = data?.has_unposted === true;
  const clearFilters = () => {
    setSearch("");
    setSupplierId("");
    setKindFilter("");
    setStatusFilter("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  };
  const hasFilters = Boolean(
    search || supplierId || kindFilter || statusFilter || dateFrom || dateTo,
  );

  return (
    <Card>
      <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-6">
        <Field label="بحث">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="رقم الفاتورة أو اسم المورد"
          />
        </Field>
        <Field label="المورد">
          <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">كل الموردين</option>
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="النوع">
          <Select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
            <option value="">الكل</option>
            <option value="products">منتجات</option>
            <option value="phones">هواتف</option>
          </Select>
        </Field>
        <div className="flex items-end gap-1">
          <Field label="حالة السداد">
            <div className="flex h-[46px] items-center gap-1 rounded-xl border border-line bg-white p-1">
              {[
                { value: "", label: "الكل" },
                { value: "paid", label: "مسددة" },
                { value: "partial", label: "جزئي" },
                { value: "unpaid", label: "آجل" },
              ].map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={statusFilter === item.value}
                  className={`rounded-lg px-2 py-1 text-xs font-semibold ${statusFilter === item.value ? "bg-brand text-white" : "text-slate-600 hover:bg-slate-100"}`}
                  onClick={() => setStatusFilter(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </Field>
        </div>
        <Field label="من">
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        </Field>
        <div className="flex items-end gap-2">
          <Field label="إلى">
            <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </Field>
          <Button
            type="button"
            variant="ghost"
            className="mb-0 h-[46px] shrink-0 px-3"
            disabled={!hasFilters}
            onClick={clearFilters}
          >
            مسح
          </Button>
        </div>
      </div>
      {loading ? (
        <Loading />
      ) : !data?.items.length ? (
        <Empty text="لا توجد فواتير مشتريات" />
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <th className="p-3">رقم الفاتورة</th>
                <th className="p-3">التاريخ</th>
                <th className="p-3">المورد</th>
                <th className="p-3">النوع</th>
                <th className="p-3">الإجمالي</th>
                <th className="p-3">المدفوع</th>
                <th className="p-3">الباقي</th>
                <th className="p-3">السداد</th>
                {showStatus && <th className="p-3">الحالة</th>}
                <th className="p-3" aria-label="خيارات" />
              </tr>
            </thead>
            <tbody>
              {data.items.map((purchase) => {
                const returned = purchase.returned ?? 0;
                const remaining = purchase.remaining ?? 0;
                const supplier = purchase.is_individual
                  ? `فرد${purchase.seller_name ? ` · ${purchase.seller_name}` : ""}`
                  : purchase.supplier_name || "—";
                return (
                  <tr
                    key={purchase.id}
                    className="cursor-pointer border-t hover:bg-slate-50"
                    onClick={() => void openDetail(purchase.id)}
                  >
                    <td className="p-3 font-bold">
                      <bdi dir="ltr">#{purchase.number}</bdi>
                      {returned > 0 && (
                        <span className="mt-1 block w-fit rounded-full bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700">
                          عليها مرتجع
                        </span>
                      )}
                    </td>
                    <td className="p-3">{arabicDate(purchase.invoice_date)}</td>
                    <td className="p-3">{supplier}</td>
                    <td className="p-3">
                      <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
                        {purchase.kind === "products" ? "منتجات" : "هواتف"}
                      </span>
                    </td>
                    <td className="p-3">
                      <Money value={purchase.total} />
                      {returned > 0 && (
                        <span className="mt-1 block text-xs text-slate-500">
                          مرتجع −<Money value={returned} tone="inherit" />
                        </span>
                      )}
                    </td>
                    <td className="p-3"><Money value={purchase.paid ?? 0} /></td>
                    <td className="p-3">
                      <Money value={remaining} tone={remaining > 0 ? "payable" : "default"} />
                    </td>
                    <td className="p-3">{paymentStatusBadge(purchase.payment_status)}</td>
                    {showStatus && (
                      <td className="p-3">{purchaseStatusBadge(purchase.status)}</td>
                    )}
                    <td className="p-3" onClick={(event) => event.stopPropagation()}>
                      <div className="flex justify-end">
                        <ActionMenu
                          label={`خيارات الفاتورة ${purchase.number}`}
                          items={[
                            {
                              label: "التفاصيل",
                              onSelect: () => {
                                void openDetail(purchase.id);
                              },
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <Pager
            page={page}
            total={data.total}
            pageSize={data.page_size}
            setPage={setPage}
          />
        </>
      )}
    </Card>
  );
}

/** Phone invoice edit form: حقل كل هاتف يحمل رقمه — paths: items.N.phone.* (server) → phone_{N+1} (UI). */
const phoneEditSpecs = (count: number): FieldSpec[] => [
  { id: "supplier_id", label: "المورد", path: "supplier_id" },
  { id: "notes", label: "ملاحظات", path: "notes" },
  { id: "reason", label: "سبب التعديل", path: "reason" },
  ...Array.from({ length: count }, (_, i) => ({ id: `phone_${i + 1}`, label: `هاتف ${i + 1}`, path: `items.${i}` })),
];

function PurchaseDetails({
  purchase,
  close,
  onUpdated,
}: {
  purchase: PurchaseDetail;
  close: () => void;
  onUpdated: (purchase: PurchaseDetail) => void;
}) {
  const { can } = usePermissions();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [closeWithReceived, setCloseWithReceived] = useState(false);
  const [showReceiveAddProduct, setShowReceiveAddProduct] = useState(false);
  const [receiveExtraPhoneModel, setReceiveExtraPhoneModel] = useState("");
  const [receiveExtraPhoneModelLabel, setReceiveExtraPhoneModelLabel] = useState<string | null>(null);
  const [showReceiveAddPhone, setShowReceiveAddPhone] = useState(false);

  const [returning, setReturning] = useState(false);
  const phoneEdit = useFormValidation();

  function startEdit() {
    setSupplierId(purchase.supplier_id ? String(purchase.supplier_id) : "");
    setNotes(purchase.notes ?? "");
    setReason("");
    setMessage("");
    void api<Supplier[]>("/suppliers")
      .then(setSuppliers)
      .catch(() => undefined);
    setEditing(true);
  }
  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const specs = phoneEditSpecs(purchase.items.length);
    const local: FormError[] = [];
    if (!purchase.is_individual && !supplierId) local.push({ fieldId: "supplier_id", label: "المورد", message: "المورد مطلوب" });
    if (reason.trim().length < 3) local.push({ fieldId: "reason", label: "سبب التعديل", message: "سبب التعديل مطلوب" });
    const errs = phoneEdit.validate(specs, null, { supplier_id: supplierId, notes, reason }, local);
    if (errs.length) {
      phoneEdit.focusFirst();
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      const updated = await api<PurchaseDetail>(`/purchases/${purchase.id}`, {
        method: "PATCH",
        body: {
          ...(purchase.is_individual
            ? {}
            : { supplier_id: Number(supplierId) }),
          notes,
          reason,
        },
      });
      onUpdated(updated);
      setEditing(false);
      toast.toast({
        kind: "success",
        title: "تم تعديل الفاتورة",
        message: "تم تسجيل التعديل وسببه في سجل التدقيق",
      });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        const list = serverErrorsToFormErrors(err, phoneEditSpecs(purchase.items.length));
        if (list.length) {
          phoneEdit.setErrors(list);
          phoneEdit.focusFirst();
          return;
        }
      }
      setMessage(err instanceof ApiRequestError ? err.messageAr : "تعذر تعديل الفاتورة");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card data-testid="purchase-details">
      <div className="flex justify-between items-center mb-4">
        <h2 id="purchase-details" className="text-xl font-bold">
          تفاصيل فاتورة الشراء #{purchase.number}
        </h2>
        <div className="flex gap-2">
          {purchase.status === "posted" &&
            !editing &&
            !returning &&
            can("action.purchase.return") && (
              <Button variant="ghost" onClick={() => setReturning(true)}>
                مرتجع للمورد
              </Button>
            )}
          {purchase.status === "posted" &&
            !editing &&
            can("action.purchase.edit") && (
              <Button variant="ghost" onClick={startEdit}>
                تعديل
              </Button>
            )}
          <Button variant="ghost" onClick={close}>
            إغلاق
          </Button>
        </div>
      </div>
      {editing && (
        <form
          onSubmit={saveEdit}
          className="mb-5 space-y-3 rounded-xl bg-slate-50 p-4"
        >
          <ErrorSummary form={phoneEdit} />
          <p className="text-sm text-slate-600">
            يمكن تعديل المورد والملاحظات فقط. الكميات والأسعار لا تتغير.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {!purchase.is_individual && (
            <FormField id="supplier_id" label="المورد" form={phoneEdit}>
              <Select
                value={supplierId}
                onChange={(ev) => setSupplierId(ev.target.value)}
              >
                <option value="">اختر المورد</option>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </Select>
            </FormField>
            )}
            <FormField id="notes" label="ملاحظات" form={phoneEdit}>
              <Input
                value={notes}
                onChange={(ev) => setNotes(ev.target.value)}
              />
            </FormField>
            <FormField id="reason" label="سبب التعديل" form={phoneEdit}>
              <Input
                value={reason}
                onChange={(ev) => setReason(ev.target.value)}
              />
            </FormField>
          </div>
          {message && <div className="text-sm text-red-700">{message}</div>}
          <div className="flex gap-2">
            <Button
              type="submit"
              variant="success"
              disabled={saving}
            >
              {saving ? "جاري الحفظ…" : "حفظ التعديل"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditing(false)}
            >
              إلغاء
            </Button>
          </div>
        </form>
      )}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5 text-sm">
        <div>
          التاريخ: <strong>{purchase.invoice_date}</strong>
        </div>
        <div>
          المورد:{" "}
          <strong>
            {purchase.supplier_name ||
              (purchase.is_individual ? "فرد (مستعمل)" : "—")}
          </strong>
        </div>
        <div>
          الحالة:{" "}
          <strong>
            {purchase.status === "posted" ? "معتمدة" : purchase.status}
          </strong>
        </div>
        <div>
          الإجمالي: <strong>{<Money value={purchase.total} />}</strong>
        </div>
      </div>
      <Table>
        <thead>
          <tr>
            <th className="p-3">الصنف</th>
            <th className="p-3">الكمية</th>
            <th className="p-3">التكلفة</th>
            <th className="p-3">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          {purchase.items.map((item) => (
            <tr className="border-t" key={item.id}>
              <td className="p-3">
                {item.product_name ||
                  `${item.phone_brand || ""} ${item.phone_model || ""}`}
                <div className="text-xs text-slate-500">{item.imei || ""}</div>
              </td>
              <td className="p-3">{item.qty}</td>
              <td className="p-3">{<Money value={item.unit_cost} />}</td>
              <td className="p-3">{<Money value={item.line_total} />}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      {returning && (
        <ReturnPanel
          kind="purchase"
          invoiceId={purchase.id}
          invoiceNumber={purchase.number}
          onClose={() => setReturning(false)}
          onDone={() => setReturning(false)}
        />
      )}
      {purchase.status === "posted" && (
        <PurchaseAttachments purchaseId={purchase.id} />
      )}
    </Card>
  );
}

type Attachment = {
  id: number;
  original_name: string;
  mime: string;
  size: number;
  created_at: string;
};

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function PurchaseAttachments({ purchaseId }: { purchaseId: number }) {
  const { can } = usePermissions();
  const canAttach = can("action.purchase.attachment");
  const toast = useToast();
  const [items, setItems] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [reason, setReason] = useState("");

  async function load() {
    try {
      setItems(await api<Attachment[]>(`/purchases/${purchaseId}/attachments`));
    } catch {
      setItems([]);
    }
  }
  useEffect(() => {
    if (!canAttach) {
      setItems([]);
      return;
    }
    void load();
    setDeletingId(null);
    setMessage("");
  }, [purchaseId, canAttach]);

  function errorText(err: unknown, fallback: string) {
    return err instanceof ApiRequestError ? err.messageAr : fallback;
  }

  async function onPick(file: File | undefined) {
    if (!file || busy) return;
    setMessage("");
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setMessage("حجم الملف أكبر من 10 ميجا");
      return;
    }
    setBusy(true);
    try {
      await apiUploadFile(`/purchases/${purchaseId}/attachments`, file);
      await load();
      toast.toast({
        kind: "success",
        title: "تم رفع المرفق",
        message: "تم حفظ الملف مع الفاتورة",
      });
    } catch (err) {
      setMessage(errorText(err, "تعذر رفع الملف"));
    } finally {
      setBusy(false);
    }
  }

  async function download(item: Attachment) {
    setMessage("");
    try {
      await apiDownload(
        `/purchases/${purchaseId}/attachments/${item.id}`,
        item.original_name,
      );
    } catch (err) {
      setMessage(errorText(err, "تعذر تنزيل الملف"));
    }
  }

  async function confirmDelete(item: Attachment) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      await apiDeleteWithBody(`/purchases/${purchaseId}/attachments/${item.id}`, {
        reason,
      });
      setDeletingId(null);
      setReason("");
      await load();
      toast.toast({
        kind: "success",
        title: "تم حذف المرفق",
        message: "تم تسجيل الحذف وسببه في سجل التدقيق",
      });
    } catch (err) {
      setMessage(errorText(err, "تعذر حذف المرفق"));
    } finally {
      setBusy(false);
    }
  }

  if (!canAttach) return null;

  return (
    <div className="mt-6 space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold">المرفقات</h3>
        <label className="cursor-pointer rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50">
          {busy ? "جاري التنفيذ…" : "رفع صورة أو PDF"}
          <input
            type="file"
            className="hidden"
            disabled={busy || items.length >= 5}
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              void onPick(file);
            }}
          />
        </label>
      </div>
      <p className="text-xs text-slate-500">
        المسموح: JPEG و PNG و WebP و PDF - بحد أقصى 10 ميجا للملف و5 مرفقات للفاتورة.
      </p>
      {message && <div className="text-sm text-red-700">{message}</div>}
      {items.length === 0 ? (
        <div className="py-3 text-sm text-slate-500">لا توجد مرفقات</div>
      ) : (
        <ul className="divide-y rounded-xl border border-slate-200">
          {items.map((item) => (
            <li key={item.id} className="space-y-2 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">{item.original_name}</div>
                  <div className="text-xs text-slate-500">
                    {item.mime === "application/pdf" ? "PDF" : "صورة"} —{" "}
                    {(item.size / 1024).toFixed(0)} كيلوبايت
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-9 px-3"
                    onClick={() => void download(item)}
                  >
                    تنزيل
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-9 px-3"
                    onClick={() => {
                      setDeletingId(deletingId === item.id ? null : item.id);
                      setReason("");
                    }}
                  >
                    حذف
                  </Button>
                </div>
              </div>
              {deletingId === item.id && (
                <div className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3">
                  <div className="min-w-[220px] flex-1">
                    <Field label="سبب الحذف *">
                      <Input
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </Field>
                  </div>
                  <Button
                    type="button"
                    variant="success"
                    disabled={busy || reason.trim().length < 3}
                    onClick={() => void confirmDelete(item)}
                  >
                    تأكيد الحذف
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Pager({
  page,
  total,
  pageSize,
  setPage,
}: {
  page: number;
  total: number;
  pageSize: number;
  setPage: (v: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex justify-between items-center mt-4 text-sm">
      <span>إجمالي النتائج: {total}</span>
      <div className="flex gap-2">
        <Button
          variant="ghost"
          className="h-9 px-3"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          السابق
        </Button>
        <span className="py-2">
          صفحة {page} من {pages}
        </span>
        <Button
          variant="ghost"
          className="h-9 px-3"
          disabled={page >= pages}
          onClick={() => setPage(page + 1)}
        >
          التالي
        </Button>
      </div>
    </div>
  );
}
const Loading = () => (
  <div className="py-8 text-center text-slate-500">جاري التحميل…</div>
);
const Empty = ({ text }: { text: string }) => (
  <div className="py-8 text-center text-slate-500">{text}</div>
);
