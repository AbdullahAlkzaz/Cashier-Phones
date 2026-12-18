import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { createContext } from "react";
import { ProductProfile } from "./ProductProfile";
import { egpToPiasters, formatCompactNumber } from "@cashier/shared";
import { api, apiBlob, apiMultipart, ApiRequestError } from "../lib/api";
import { ar } from "../lib/ar";
import { usePermissions } from "../lib/usePermissions";
import {
  ActionMenu,
  Button,
  Card,
  Field,
  formatCount,
  Input,
  Money,
  Select,
  StatCard,
  Table,
} from "../components/ui";
import { PageHeader } from "../components/PageHeader";
import { Tabs, type TabItem } from "../components/Tabs";
import { PhonesPanel } from "./PhonesPanel";
import { MovementsPanel } from "./MovementsPanel";
import { ImportBatchesPanel } from "./ImportBatchesPanel";
import { ProductImportWizard } from "./ProductImportWizard";
import { ShortagesPanel } from "./ShortagesPanel";
import { useToast } from "../components/Toast";
import {
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  FileSpreadsheet,
  History,
  ImagePlus,
  Package,
  PackageX,
  Pencil,
  Plus,
  Smartphone,
  Tag,
  Tags,
  Trash2,
  Upload,
  X,
} from "lucide-react";

type Tab = "products" | "phones" | "categories" | "movements" | "shortages";
export type Category = {
  id: number;
  name: string;
  is_active: number;
  product_count: number;
};
export type InventorySummary = {
  active_products: number;
  low_stock_products: number;
  out_of_stock_products: number;
  stock_value: number;
  phones_total: number;
  phones_available: number;
  phones_available_cost: number;
  phones_sold_this_month: number;
  month: string;
};
export type Product = {
  id: number;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  type: "accessory" | "spare_part";
  category_id?: number | null;
  category_name?: string | null;
  cost_price: number;
  sale_price: number;
  min_qty: number;
  current_qty: number;
  stock_status?: "in" | "low" | "out";
  margin_percent?: number | null;
  is_active: number;
  image_path?: string | null;
  thumb_path?: string | null;
};
type Page<T> = { items: T[]; page: number; page_size: number; total: number };

function InventoryPageInner({ onReceiveOrder }: { onReceiveOrder?: (orderId: number) => void } = {}) {
  const { can } = usePermissions();
  const canManageProducts = can("action.product.manage");
  const canManageCategories = can("action.category.manage");
  const canImport = can("action.inventory.import");
  const canViewCost = can("view.cost");
  const canOpenProfile = can("tab.inventory.products") || canViewCost;
  const canSeeCategories = can("tab.inventory.categories");
  const listProducts = can("tab.inventory.products");
  const listPhones = can("tab.inventory.phones");
  const [tab, setTab] = useState<Tab>(() => {
    const saved = localStorage.getItem("inventory.tab");
    return saved === "products" ||
      saved === "phones" ||
      saved === "categories" ||
      saved === "movements" ||
      saved === "shortages"
      ? saved
      : "products";
  });
  useEffect(() => {
    localStorage.setItem("inventory.tab", tab);
  }, [tab]);
  const tabs: TabItem[] = [
    ...(listProducts
      ? [{ key: "products", label: ar.inventory.products, icon: Package }]
      : []),
    ...(listPhones ? [{ key: "phones", label: "الهواتف", icon: Smartphone }] : []),
    ...(can("tab.inventory.categories")
      ? [{ key: "categories", label: ar.inventory.categories, icon: Tag }]
      : []),
    ...(can("tab.inventory.movements")
      ? [{ key: "movements", label: "حركات المخزون", icon: ArrowLeftRight }]
      : []),
    ...(can("view.shortages")
      ? [{ key: "shortages", label: "النواقص", icon: AlertTriangle }]
      : []),
  ];
  const activeTab: Tab | null = tabs.some((item) => item.key === tab)
    ? tab
    : ((tabs[0]?.key as Tab | undefined) ?? null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Page<Product> | null>(null);
  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [stockFilter, setStockFilter] = useState<"all" | "low" | "out">("all");
  const [activeFilter, setActiveFilter] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [batchesOpen, setBatchesOpen] = useState(false);
  async function loadCategories() {
    setCategories(await api<Category[]>("/categories"));
  }
  async function loadSummary() {
    setSummaryLoading(true);
    setSummaryError("");
    try {
      setSummary(await api<InventorySummary>("/inventory/summary"));
    } catch (e) {
      setSummary(null);
      setSummaryError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل ملخص المخزون");
    } finally {
      setSummaryLoading(false);
    }
  }
  async function loadProducts() {
    setLoading(true);
    setError("");
    try {
      const q = search.trim();
      if (!q) {
        const query = new URLSearchParams({
          page: String(page),
          page_size: "12",
          search,
          stock: stockFilter,
        });
        if (categoryFilter) query.set("category_id", categoryFilter);
        if (activeFilter) query.set("active", activeFilter);
        setProducts(await api<Page<Product>>(`/products?${query}`));
        return;
      }
      const result = await api<{ items: Array<{ data?: Record<string, unknown> }> }>(
        `/search?q=${encodeURIComponent(q)}&types=product&limit=50`,
      );
      let items = result.items
        .map((item) => item.data as Product | undefined)
        .filter(Boolean) as Product[];
      if (categoryFilter)
        items = items.filter((p) => String(p.category_id ?? "") === categoryFilter);
      if (activeFilter)
        items = items.filter((p) => String(p.is_active) === activeFilter);
      if (stockFilter === "low")
        items = items.filter((p) => p.stock_status === "low");
      if (stockFilter === "out")
        items = items.filter((p) => p.stock_status === "out");
      setProducts({ items, page: 1, page_size: 12, total: items.length });
    } catch (e) {
      setError(
        e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل المنتجات",
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (canSeeCategories) void loadCategories().catch(() => undefined);
    void loadSummary();
  }, [canSeeCategories]);
  useEffect(() => {
    if (activeTab === "products") void loadProducts();
    else if (activeTab === "categories" && canSeeCategories)
      void loadCategories().catch((e) =>
        setError(
          e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل التصنيفات",
        ),
      );
  }, [activeTab, page, search, categoryFilter, stockFilter, activeFilter, canSeeCategories]);
  useEffect(() => {
    const refresh = () => {
      void loadProducts();
      if (canSeeCategories) void loadCategories().catch(() => undefined);
      void loadSummary();
    };
    window.addEventListener("inventory-changed", refresh);
    return () => window.removeEventListener("inventory-changed", refresh);
  });
  const addProductAction = canManageProducts ? (
    <Button
      type="button"
      onClick={() => {
        if (formOpen) {
          closeForm();
          return;
        }
        setEditing(null);
        setFormOpen(true);
      }}
    >
      {formOpen ? (
        <>
          <X className="me-2 inline-block h-4 w-4" aria-hidden="true" />
          {ar.inventory.closeForm}
        </>
      ) : (
        <>
          <Plus className="me-2 inline-block h-4 w-4" aria-hidden="true" />
          {ar.inventory.addProduct}
        </>
      )}
    </Button>
  ) : null;
  const action =
    activeTab === "products" ? (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {addProductAction}
        {canImport && (
          <>
            <Button
              type="button"
              variant="ghost"
              data-testid="open-product-import"
              onClick={() => setImportOpen(true)}
            >
              <FileSpreadsheet className="me-2 inline-block h-4 w-4" aria-hidden="true" />
              استيراد Excel
            </Button>
            <Button
              type="button"
              variant="ghost"
              data-testid="open-import-batches"
              onClick={() => setBatchesOpen(true)}
            >
              <History className="me-2 inline-block h-4 w-4" aria-hidden="true" />
              دفعات الاستيراد
            </Button>
          </>
        )}
      </div>
    ) : activeTab === "categories" && canManageCategories ? (
      <Button type="button" onClick={() => setFormOpen((open) => !open)}>
        {formOpen ? (
          <>
            <X className="me-2 inline-block h-4 w-4" aria-hidden="true" />
            {ar.inventory.closeForm}
          </>
        ) : (
          <>
            <Plus className="me-2 inline-block h-4 w-4" aria-hidden="true" />
            {ar.inventory.addCategory}
          </>
        )}
      </Button>
    ) : undefined;
  function editProduct(product: Product) {
    setEditing(product);
    setFormOpen(true);
  }
  function closeForm() {
    setEditing(null);
    setFormOpen(false);
  }
  return (
    <div className="space-y-6">
      <PageHeader
        icon={Package}
        title={ar.inventory.title}
        subtitle={ar.inventory.subtitle}
        action={
          activeTab === "phones" ? (
            <div id="phones-action-slot" />
          ) : activeTab === "products" || activeTab === "categories" ? (
            action
          ) : undefined
        }
      />
      <Tabs
        tabs={tabs}
        active={activeTab ?? "products"}
        onChange={(key) => {
          setTab(key as Tab);
          setPage(1);
          setFormOpen(false);
          setEditing(null);
          setImportOpen(false);
          setBatchesOpen(false);
          setError("");
        }}
      />
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700"
        >
          {error}
        </div>
      )}
      {activeTab === "products" && listProducts && (
        <>
          {summaryError ? (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              <span>{summaryError}</span>
              <button
                type="button"
                className="me-3 font-semibold underline underline-offset-2"
                onClick={() => void loadSummary()}
              >
                {ar.common.retry}
              </button>
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard compact
              label={ar.inventory.activeProducts}
              value={summaryError ? "—" : formatCompactNumber(summary?.active_products ?? 0)}
              note={ar.inventory.activeProductsNote}
              icon={Package}
              tone="blue"
              loading={summaryLoading}
            />
            <StatCard compact
              label={ar.inventory.lowStock}
              value={summaryError ? "—" : formatCompactNumber(summary?.low_stock_products ?? 0)}
              note={ar.inventory.lowStockNote}
              icon={AlertTriangle}
              tone={!summaryLoading && !summaryError && (summary?.low_stock_products ?? 0) === 0 ? "neutral" : "amber"}
              loading={summaryLoading}
              selected={stockFilter === "low"}
              onClick={() => {
                setStockFilter((v) => (v === "low" ? "all" : "low"));
                setPage(1);
              }}
            />
            <StatCard compact
              label={ar.inventory.outOfStock}
              value={summaryError ? "—" : formatCompactNumber(summary?.out_of_stock_products ?? 0)}
              note={ar.inventory.outOfStockNote}
              icon={PackageX}
              tone={!summaryLoading && !summaryError && (summary?.out_of_stock_products ?? 0) === 0 ? "neutral" : "red"}
              loading={summaryLoading}
              selected={stockFilter === "out"}
              onClick={() => {
                setStockFilter((v) => (v === "out" ? "all" : "out"));
                setPage(1);
              }}
            />
            {canViewCost && (
              <StatCard compact
                label={ar.inventory.stockValue}
                value={summaryError ? "—" : <Money compact value={summary?.stock_value ?? 0} tone="inherit" />}
                note={ar.inventory.stockValueNote}
                icon={Banknote}
                tone="blue"
                loading={summaryLoading}
              />
            )}
          </div>
          <div className="flex flex-wrap items-end gap-3.5">
            <div className="min-w-[240px] flex-[2]">
              <Field label={ar.inventory.search}>
                <Input
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(1);
                  }}
                  placeholder={ar.inventory.search}
                />
              </Field>
            </div>
            {canSeeCategories && (
              <div className="min-w-[160px] flex-1">
                <Field label={ar.inventory.categoryFilter}>
                  <Select
                    value={categoryFilter}
                    onChange={(event) => {
                      setCategoryFilter(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">{ar.inventory.allCategories}</option>
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            )}
            <div className="flex items-end gap-1.5">
              {(
                [
                  ["all", ar.inventory.stockAll],
                  ["low", ar.inventory.stockLow],
                  ["out", ar.inventory.stockOut],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={stockFilter === value}
                  onClick={() => {
                    setStockFilter(value);
                    setPage(1);
                  }}
                  className={`h-[46px] rounded-xl px-4 text-sm font-semibold transition ${
                    stockFilter === value
                      ? "bg-brand text-white"
                      : "border border-line bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="min-w-[150px] flex-1">
              <Field label={ar.inventory.status}>
                <Select
                  value={activeFilter}
                  onChange={(event) => {
                    setActiveFilter(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">{ar.inventory.statusAll}</option>
                  <option value="1">{ar.inventory.active}</option>
                  <option value="0">{ar.inventory.inactive}</option>
                </Select>
              </Field>
            </div>
          </div>
          {formOpen && canManageProducts && (
            <ProductForm
              editing={editing}
              categories={categories}
              onDone={async () => {
                closeForm();
                await loadProducts();
                void loadSummary();
              }}
            />
          )}
          <ProductTable
            data={products?.items ?? []}
            loading={loading}
            total={products?.total ?? 0}
            page={page}
            pageSize={products?.page_size ?? 12}
            setPage={setPage}
            onEdit={editProduct}
            onReload={async () => {
              await loadProducts();
              await loadSummary();
            }}
            canEdit={canManageProducts}
            canViewCost={canViewCost}
            canOpenProfile={canOpenProfile}
            loadError={error}
          />
        </>
      )}
      {activeTab === "categories" && can("tab.inventory.categories") && (
        <CategoriesPanel
          data={categories}
          loading={loading}
          formOpen={formOpen && canManageCategories}
          canManage={canManageCategories}
          onCloseForm={() => setFormOpen(false)}
          onReload={async () => {
            await loadCategories();
            await loadSummary();
          }}
        />
      )}
      {activeTab === "phones" && listPhones && <PhonesPanel />}
      {activeTab === "movements" && can("tab.inventory.movements") && (
        <MovementsPanel />
      )}
      {activeTab === "shortages" && can("view.shortages") && <ShortagesPanel onReceiveOrder={onReceiveOrder} />}
      {canImport && (
        <ProductImportWizard
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onImported={async () => {
            await loadProducts();
            await loadSummary();
          }}
        />
      )}
      {canImport && batchesOpen && (
        <ImportBatchesPanel onClose={() => setBatchesOpen(false)} />
      )}
    </div>
  );
}

export function ProductForm({
  editing,
  categories,
  onDone,
}: {
  editing: Product | null;
  categories: Category[];
  onDone: () => Promise<void>;
}) {
  const toast = useToast();
  const [form, setForm] = useState({
    name: editing?.name ?? "",
    sku: editing?.sku ?? "",
    barcode: editing?.barcode ?? "",
    type: editing?.type ?? "accessory",
    category_id: editing?.category_id ? String(editing.category_id) : "",
    cost_price: editing ? String(editing.cost_price / 100) : "0",
    sale_price: editing ? String(editing.sale_price / 100) : "0",
    opening_qty: "0",
    min_qty: editing ? String(editing.min_qty) : "0",
  });
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    if (editing?.thumb_path)
      void apiBlob(`/products/${editing.id}/image?variant=thumb`)
        .then((blob) => {
          if (active) setPreview(URL.createObjectURL(blob));
        })
        .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [editing]);
  useEffect(
    () => () => {
      if (preview.startsWith("blob:")) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  function chooseImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
      return setMessage("اختر صورة JPG أو PNG أو WebP");
    if (file.size > 5 * 1024 * 1024)
      return setMessage("حجم الصورة يجب ألا يتجاوز 5 ميجابايت");
    setImageFile(file);
    setPreview(URL.createObjectURL(file));
    setMessage("");
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setMessage("");
    const cost = egpToPiasters(form.cost_price);
    const sale = egpToPiasters(form.sale_price);
    const openingQty = Number(form.opening_qty);
    if (
      cost === null ||
      sale === null ||
      !Number.isInteger(openingQty) ||
      openingQty < 0
    ) {
      setMessage("أدخل الأسعار والكمية الافتتاحية بصورة صحيحة");
      toast.toast({
        kind: "warning",
        title: "بيانات غير مكتملة",
        message: "أدخل الأسعار والكمية الافتتاحية بصورة صحيحة",
      });
      setSaving(false);
      return;
    }
    try {
      const body = {
        name: form.name,
        sku: form.sku || undefined,
        barcode: form.barcode || undefined,
        type: form.type,
        category_id: form.category_id ? Number(form.category_id) : null,
        cost_price: cost,
        sale_price: sale,
        ...(editing ? {} : { opening_qty: openingQty }),
        min_qty: Number(form.min_qty),
      };
      const saved = editing
        ? await api<Product>(`/products/${editing.id}`, {
            method: "PATCH",
            body,
          })
        : await api<Product>("/products", { method: "POST", body });
      const id = saved.id ?? editing?.id;
      if (imageFile && id)
        await apiMultipart(`/products/${id}/image`, imageFile);
      await onDone();
      toast.toast({
        kind: "success",
        title: "تم الحفظ",
        message: editing ? "تم تعديل المنتج وصورته إن وُجدت" : "تم إنشاء المنتج",
      });
    } catch (e) {
      const message =
        e instanceof ApiRequestError ? e.messageAr : "تعذر حفظ المنتج";
      setMessage(message);
      toast.toast({
        kind: "error",
        title: "تعذر حفظ المنتج",
        message,
        persistent: true,
      });
    } finally {
      setSaving(false);
    }
  }
  async function deleteImage() {
    if (!editing || !window.confirm("هل تريد حذف صورة المنتج؟")) return;
    try {
      await api(`/products/${editing.id}/image`, { method: "DELETE" });
      setPreview("");
      setImageFile(null);
      setMessage("تم حذف الصورة");
      toast.toast({
        kind: "success",
        title: "تم حذف الصورة",
        message: "تم حذف صورة المنتج",
      });
    } catch (e) {
      const message =
        e instanceof ApiRequestError ? e.messageAr : "تعذر حذف الصورة";
      setMessage(message);
      toast.toast({
        kind: "error",
        title: "تعذر حذف الصورة",
        message,
        persistent: true,
      });
    }
  }
  return (
    <Card>
      <form onSubmit={submit} className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <Field label="اسم المنتج">
          <Input
            required
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
          />
        </Field>
        <Field label="النوع">
          <Select
            value={form.type}
            onChange={(event) =>
              setForm({
                ...form,
                type: event.target.value as "accessory" | "spare_part",
              })
            }
          >
            <option value="accessory">إكسسوار</option>
            <option value="spare_part">قطعة غيار</option>
          </Select>
        </Field>
        <Field label="التصنيف">
          <Select
            value={form.category_id}
            onChange={(event) =>
              setForm({ ...form, category_id: event.target.value })
            }
          >
            <option value="">بدون تصنيف</option>
            {categories
              .filter((category) => category.is_active)
              .map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
          </Select>
        </Field>
        <Field label="SKU">
          <Input
            value={form.sku}
            onChange={(event) => setForm({ ...form, sku: event.target.value })}
          />
        </Field>
        <Field label="الباركود">
          <Input
            value={form.barcode}
            onChange={(event) =>
              setForm({ ...form, barcode: event.target.value })
            }
          />
        </Field>
        <Field label="التكلفة بالجنيه">
          <Input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={form.cost_price}
            onChange={(event) =>
              setForm({ ...form, cost_price: event.target.value })
            }
          />
        </Field>
        <Field label="سعر البيع بالجنيه">
          <Input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={form.sale_price}
            onChange={(event) =>
              setForm({ ...form, sale_price: event.target.value })
            }
          />
        </Field>
        {!editing && (
          <Field label="الكمية الافتتاحية">
            <Input
              type="number"
              min="0"
              step="1"
              value={form.opening_qty}
              onChange={(event) =>
                setForm({ ...form, opening_qty: event.target.value })
              }
            />
            <p className="mt-1 text-xs text-slate-500">
              تُسجَّل كرصيد افتتاحي للمنتج الجديد بلا حركة نقدية.
            </p>
          </Field>
        )}
        <Field label="الحد الأدنى">
          <Input
            type="number"
            min="0"
            step="1"
            value={form.min_qty}
            onChange={(event) =>
              setForm({ ...form, min_qty: event.target.value })
            }
          />
        </Field>
        <div className="md:col-span-4">
          <ProductImageEditor
            preview={preview}
            saved={Boolean(editing?.image_path)}
            onChoose={chooseImage}
            onDelete={deleteImage}
          />
        </div>
        <div className="flex gap-2 md:col-span-4">
          <Button type="submit" disabled={saving}>
            <Upload className="me-2 inline-block h-4 w-4" aria-hidden="true" />
            {saving ? "جاري الحفظ…" : editing ? "حفظ التعديل" : "حفظ المنتج"}
          </Button>
          {message && (
            <span className="self-center text-sm text-slate-600">
              {message}
            </span>
          )}
        </div>
      </form>
    </Card>
  );
}

function ProductImageEditor({
  preview,
  saved,
  onChoose,
  onDelete,
}: {
  preview: string;
  saved: boolean;
  onChoose: (event: ChangeEvent<HTMLInputElement>) => void;
  onDelete: () => Promise<void>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4">
      <div className="grid h-24 w-24 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-white">
        {preview ? (
          <img
            src={preview}
            alt="معاينة صورة المنتج"
            className="h-full w-full object-cover"
          />
        ) : (
          <Package className="h-9 w-9 text-slate-300" aria-hidden="true" />
        )}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-semibold text-slate-700">
          {ar.inventory.image}
        </p>
        <p className="text-xs text-slate-500">{ar.inventory.imageHelp}</p>
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex h-10 cursor-pointer items-center rounded-xl bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-slate-300 transition hover:bg-slate-100 focus-within:ring-2 focus-within:ring-brand/40">
            <ImagePlus className="me-2 h-4 w-4" aria-hidden="true" />
            {ar.inventory.chooseImage}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={onChoose}
            />
          </label>
          {saved && (
            <Button
              type="button"
              variant="ghost"
              className="h-10 px-4 text-red-700 hover:bg-red-50"
              onClick={() => void onDelete()}
            >
              <Trash2 className="me-2 h-4 w-4" aria-hidden="true" />
              {ar.inventory.deleteImage}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function ProductTable({
  data,
  loading,
  total,
  page,
  pageSize,
  setPage,
  onEdit,
  onReload,
  canEdit,
  canViewCost,
  canOpenProfile,
  loadError,
}: {
  data: Product[];
  loading: boolean;
  total: number;
  page: number;
  pageSize: number;
  setPage: (page: number) => void;
  onEdit: (product: Product) => void;
  onReload: () => Promise<void>;
  canEdit: boolean;
  canViewCost: boolean;
  canOpenProfile: boolean;
  loadError?: string;
}) {
  const toast = useToast();
  const stockBadge = (product: Product) => {
    const status =
      product.stock_status ??
      (product.current_qty <= 0 ? "out" : product.current_qty <= product.min_qty ? "low" : "in");
    const tone =
      status === "out"
        ? "bg-red-50 text-red-700 ring-red-200"
        : status === "low"
          ? "bg-amber-50 text-amber-700 ring-amber-200"
          : "bg-emerald-50 text-emerald-700 ring-emerald-200";
    const label =
      status === "out"
        ? ar.inventory.stockOutBadge
        : status === "low"
          ? ar.inventory.stockLowBadge
          : ar.inventory.stockIn;
    return (
      <span className={`rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${tone}`}>
        {label}
      </span>
    );
  };
  async function setActive(product: Product, active: boolean) {
    if (!active && !window.confirm("هل تريد تعطيل هذا المنتج؟")) return;
    try {
      await api(
        `/products/${product.id}/${active ? "activate" : "deactivate"}`,
        { method: "POST" },
      );
      await onReload();
    } catch (e) {
      toast.toast({
        kind: "error",
        title: active ? "تعذر تفعيل المنتج" : "تعذر تعطيل المنتج",
        message: e instanceof ApiRequestError ? e.messageAr : "تعذر تنفيذ العملية",
        persistent: true,
      });
    }
  }
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <Card>
      {loading && !data.length ? (
        <div className="space-y-3 p-4" data-testid="products-skeleton">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100" />
          ))}
        </div>
      ) : !data.length ? (
        loadError ? null : (
          <div className="py-8 text-center text-slate-500">
            {ar.inventory.noProducts}
          </div>
        )
      ) : (
        <>
          {loading && <p className="px-4 pt-3 text-xs text-slate-500">جاري التحديث…</p>}
          <Table>
            <thead>
              <tr>
                <th className="p-3">{ar.inventory.product}</th>
                {canViewCost && (
                  <>
                    <th className="p-3">{ar.inventory.cost}</th>
                    <th className="p-3">{ar.inventory.margin} %</th>
                  </>
                )}
                <th className="p-3">{ar.inventory.salePrice}</th>
                <th className="p-3">{ar.inventory.balance}</th>
                <th className="p-3">{ar.inventory.status}</th>
                {canEdit && <th className="p-3">{ar.inventory.actions}</th>}
              </tr>
            </thead>
            <tbody>
              {data.map((product) => {
                const margin =
                  product.margin_percent ??
                  (product.cost_price > 0
                    ? Math.round(
                        ((product.sale_price - product.cost_price) * 100) /
                          product.cost_price,
                      )
                    : null);
                return (
                  <ProfileCtx.Consumer key={product.id}>
                    {(openProfile) => (
                      <tr
                        className={`border-t ${canOpenProfile ? "cursor-pointer hover:bg-slate-50" : ""}`}
                        onClick={() => {
                          if (canOpenProfile) openProfile(product.id);
                        }}
                      >
                        <td className="p-3 font-semibold">
                          <div className="flex items-center gap-3">
                            <ProductThumbnail product={product} />
                            <span>
                              <span className="font-semibold text-brand">{product.name}</span>
                              <span className="block text-xs font-normal text-slate-400">
                                {product.category_name || "بدون تصنيف"} ·{" "}
                                <bdi dir="ltr">{product.sku || "—"}</bdi>
                              </span>
                            </span>
                          </div>
                        </td>
                        {canViewCost && (
                          <td className="p-3">
                            <Money value={product.cost_price} />
                          </td>
                        )}
                        {canViewCost && (
                          <td className="p-3">
                            {margin === null ? (
                              <span className="text-slate-400">—</span>
                            ) : margin < 0 ? (
                              <span className="font-bold text-red-700">
                                <bdi dir="ltr">{formatCount(margin)}%</bdi>
                                <span className="block text-xs font-normal">
                                  {ar.inventory.belowCost}
                                </span>
                              </span>
                            ) : (
                              <bdi dir="ltr" className="tabular-nums">
                                {formatCount(margin)}%
                              </bdi>
                            )}
                          </td>
                        )}
                        <td className="p-3">
                          <Money value={product.sale_price} />
                        </td>
                        <td className="p-3">
                          <bdi dir="ltr" className="tabular-nums font-bold">
                            {formatCount(product.current_qty)}
                          </bdi>
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {stockBadge(product)}
                            {product.is_active !== 1 && (
                              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-500 ring-1 ring-slate-200">
                                {ar.inventory.inactive}
                              </span>
                            )}
                          </div>
                        </td>
                        {canEdit && (
                          <td className="p-3" onClick={(event) => event.stopPropagation()}>
                            <div className="flex justify-end">
                              <ActionMenu
                                label={`خيارات ${product.name}`}
                                items={[
                                  {
                                    label: ar.inventory.edit,
                                    icon: Pencil,
                                    onSelect: () => onEdit(product),
                                  },
                                  {
                                    label: product.is_active === 1 ? ar.inventory.deactivate : "تفعيل",
                                    danger: product.is_active === 1,
                                    onSelect: () => {
                                      void setActive(product, product.is_active !== 1);
                                    },
                                  },
                                ]}
                              />
                            </div>
                          </td>
                        )}
                      </tr>
                    )}
                  </ProfileCtx.Consumer>
                );
              })}
            </tbody>
          </Table>
          <div className="mt-4 flex items-center justify-between text-sm">
            <span>إجمالي النتائج: {formatCount(total)}</span>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                className="h-9 px-3"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                السابق
              </Button>
              <span className="py-2" dir="ltr">
                صفحة {formatCount(page)} من {formatCount(pages)}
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
        </>
      )}
    </Card>
  );
}

function ProductThumbnail({
  product,
}: {
  product: { id: number; thumb_path?: string | null };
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
        <Package className="h-5 w-5 text-slate-300" aria-hidden="true" />
      )}
    </div>
  );
}

function CategoriesPanel({
  data,
  loading,
  formOpen,
  canManage,
  onCloseForm,
  onReload,
}: {
  data: Category[];
  loading: boolean;
  formOpen: boolean;
  canManage: boolean;
  onCloseForm: () => void;
  onReload: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState("");
  async function add(event: FormEvent) {
    event.preventDefault();
    try {
      await api("/categories", { method: "POST", body: { name } });
      setName("");
      setMessage(ar.inventory.categoryAdded);
      onCloseForm();
      await onReload();
    } catch (e) {
      setMessage(
        e instanceof ApiRequestError ? e.messageAr : "تعذر إضافة التصنيف",
      );
    }
  }
  async function rename(category: Category) {
    try {
      await api(`/categories/${category.id}`, {
        method: "PATCH",
        body: { name: editingName },
      });
      setEditingId(null);
      setMessage(ar.inventory.categorySaved);
      await onReload();
    } catch (e) {
      setMessage(
        e instanceof ApiRequestError ? e.messageAr : "تعذر تعديل التصنيف",
      );
    }
  }
  async function remove(category: Category) {
    if (
      !window.confirm(
        category.product_count
          ? ar.inventory.categoryLinked
          : ar.inventory.confirmDeleteCategory,
      )
    )
      return;
    try {
      await api(
        `/categories/${category.id}${category.product_count ? "/deactivate" : ""}`,
        { method: category.product_count ? "POST" : "DELETE" },
      );
      setMessage(
        category.product_count
          ? ar.inventory.categoryDisabled
          : ar.inventory.categoryDeleted,
      );
      await onReload();
    } catch (e) {
      setMessage(
        e instanceof ApiRequestError ? e.messageAr : "تعذر تنفيذ العملية",
      );
    }
  }
  return (
    <div className="space-y-4">
      {formOpen && canManage && (
        <Card>
          <form onSubmit={add} className="flex flex-wrap items-end gap-3">
            <Field label={ar.inventory.categoryName}>
              <Input
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Button type="submit">
              <Plus className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
              {ar.inventory.saveCategory}
            </Button>
            <Button type="button" variant="ghost" onClick={onCloseForm}>
              {ar.common.cancel}
            </Button>
          </form>
        </Card>
      )}
      {message && (
        <div role="status" className="text-sm text-slate-600">
          {message}
        </div>
      )}
      <Card>
        {loading ? (
          <div className="py-8 text-center text-slate-500">
            {ar.common.loading}
          </div>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className="p-3">{ar.inventory.categoryName}</th>
                <th className="p-3">{ar.inventory.productCount}</th>
                <th className="p-3">{ar.inventory.status}</th>
                {canManage && <th className="p-3">{ar.inventory.actions}</th>}
              </tr>
            </thead>
            <tbody>
              {data.map((category) => (
                <tr key={category.id} className="border-t">
                  <td className="p-3">
                    {editingId === category.id ? (
                      <Input
                        autoFocus
                        value={editingName}
                        onChange={(event) => setEditingName(event.target.value)}
                      />
                    ) : (
                      <span className="font-semibold">{category.name}</span>
                    )}
                  </td>
                  <td className="p-3">
                    <bdi dir="ltr">{formatCount(category.product_count)}</bdi>
                  </td>
                  <td className="p-3">
                    {category.is_active
                      ? ar.inventory.active
                      : ar.inventory.inactive}
                  </td>
                  {canManage && (
                    <td className="p-3">
                      <div className="flex gap-2">
                        {editingId === category.id ? (
                          <>
                            <Button
                              className="h-9 px-3"
                              onClick={() => void rename(category)}
                            >
                              {ar.inventory.saveCategory}
                            </Button>
                            <Button
                              variant="ghost"
                              className="h-9 px-3"
                              onClick={() => setEditingId(null)}
                            >
                              {ar.common.cancel}
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              variant="ghost"
                              className="h-9 px-3"
                              onClick={() => {
                                setEditingId(category.id);
                                setEditingName(category.name);
                              }}
                            >
                              <Pencil
                                className="ml-1 inline-block h-4 w-4"
                                aria-hidden="true"
                              />
                              {ar.inventory.rename}
                            </Button>
                            {category.is_active === 1 && (
                              <Button
                                variant="ghost"
                                className="h-9 px-3 text-red-700"
                                onClick={() => void remove(category)}
                              >
                                <Trash2
                                  className="ml-1 inline-block h-4 w-4"
                                  aria-hidden="true"
                                />
                                {category.product_count
                                  ? ar.inventory.deactivate
                                  : ar.inventory.delete}
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

export const ProfileCtx = createContext<(id: number) => void>(() => {});

export function InventoryPage({
  focusProductId = null,
  focusPhoneId = null,
  onFocusUsed,
  onReceiveOrder,
}: {
  /** Product chosen in the global search: open its profile. */
  focusProductId?: number | null;
  /** Phone chosen in the global search: show the phones tab. */
  focusPhoneId?: number | null;
  onFocusUsed?: () => void;
  onReceiveOrder?: (orderId: number) => void;
} = {}) {
  const { can } = usePermissions();
  const [profileId, setProfileId] = useState<number | null>(null);
  const [innerKey, setInnerKey] = useState(0);
  useEffect(() => {
    if (focusProductId == null) return;
    if (can("tab.inventory.products") || can("view.cost")) setProfileId(focusProductId);
    onFocusUsed?.();
  }, [focusProductId]);
  useEffect(() => {
    if (focusPhoneId == null) return;
    try {
      localStorage.setItem("inventory.tab", "phones");
    } catch {
      /* storage unavailable: the saved tab is simply not changed */
    }
    setProfileId(null);
    setInnerKey((key) => key + 1);
    onFocusUsed?.();
  }, [focusPhoneId]);
  return (
    <>
      <div className={profileId !== null ? "hidden" : ""} data-testid="inventory-view">
        <ProfileCtx.Provider value={setProfileId}>
          <InventoryPageInner key={innerKey} onReceiveOrder={onReceiveOrder} />
        </ProfileCtx.Provider>
      </div>
      {profileId !== null && (
        <ProductProfile id={profileId} onBack={() => setProfileId(null)} />
      )}
    </>
  );
}
