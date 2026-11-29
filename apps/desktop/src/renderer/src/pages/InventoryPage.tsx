import {
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { createContext } from "react";
import { ProductProfile } from "./ProductProfile";
import { egpToPiasters, formatEGP } from "@cashier/shared";
import { api, apiBlob, apiMultipart, ApiRequestError } from "../lib/api";
import { ar } from "../lib/ar";
import { usePermissions } from "../lib/usePermissions";
import { Button, Card, Field, Input, Select, Table } from "../components/ui";
import { PageHeader } from "../components/PageHeader";
import { Tabs, type TabItem } from "../components/Tabs";
import { PhonesPanel } from "./PhonesPanel";
import { MovementsPanel } from "./MovementsPanel";
import { useToast } from "../components/Toast";
import {
  ArrowLeftRight,
  ImagePlus,
  Package,
  Pencil,
  Plus,
  Smartphone,
  Tag,
  Tags,
  Trash2,
  Upload,
  X,
} from "lucide-react";

type Tab = "products" | "phones" | "categories" | "movements";
export type Category = {
  id: number;
  name: string;
  is_active: number;
  product_count: number;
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
  is_active: number;
  image_path?: string | null;
  thumb_path?: string | null;
};
type Page<T> = { items: T[]; page: number; page_size: number; total: number };

const productTypes = { accessory: "إكسسوار", spare_part: "قطعة غيار" } as const;

function InventoryPageInner() {
  const { can } = usePermissions();
  const canManageProducts = can("action.product.manage");
  const canManageCategories = can("action.category.manage");
  const canViewCost = can("view.cost");
  const canOpenProfile = can("tab.inventory.products") || canViewCost;
  const listProducts =
    can("tab.inventory.products") ||
    (can("page.inventory") &&
      (can("action.sale.create") || can("action.repair.addPart")));
  const listPhones =
    can("tab.inventory.phones") ||
    (can("page.inventory") &&
      (can("action.sale.create") || can("action.repair.addPart")));
  const [tab, setTab] = useState<Tab>(() => {
    const saved = localStorage.getItem("inventory.tab");
    return saved === "products" ||
      saved === "phones" ||
      saved === "categories" ||
      saved === "movements"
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
  ];
  const activeTab: Tab | null = tabs.some((item) => item.key === tab)
    ? tab
    : ((tabs[0]?.key as Tab | undefined) ?? null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Page<Product> | null>(null);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [lowStock, setLowStock] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  async function loadCategories() {
    setCategories(await api<Category[]>("/categories"));
  }
  async function loadProducts() {
    setLoading(true);
    setError("");
    try {
      const suffix = categoryFilter ? `&category_id=${categoryFilter}` : "";
      setProducts(
        await api<Page<Product>>(
          `/products?page=${page}&page_size=12&search=${encodeURIComponent(search)}${suffix}`,
        ),
      );
    } catch (e) {
      setError(
        e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل المنتجات",
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void loadCategories().catch(() => undefined);
  }, []);
  useEffect(() => {
    if (activeTab === "products") void loadProducts();
    else if (activeTab === "categories")
      void loadCategories().catch((e) =>
        setError(
          e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل التصنيفات",
        ),
      );
  }, [activeTab, page, search, categoryFilter]);
  useEffect(() => {
    const refresh = () => {
      void loadProducts();
      void loadCategories().catch(() => undefined);
    };
    window.addEventListener("inventory-changed", refresh);
    return () => window.removeEventListener("inventory-changed", refresh);
  });
  const visibleProducts = useMemo(
    () =>
      lowStock
        ? (products?.items ?? []).filter(
            (product) => product.current_qty <= product.min_qty,
          )
        : (products?.items ?? []),
    [lowStock, products],
  );
  const action =
    activeTab === "products" && canManageProducts ? (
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
          <div className="flex flex-wrap items-end gap-3.5">
            <div className="min-w-[260px] flex-[2]">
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
            <div className="min-w-[180px] flex-1">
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
            <label className="flex h-[46px] cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-white px-4 text-sm font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={lowStock}
                onChange={(event) => setLowStock(event.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand"
              />
              {ar.inventory.lowStock}
            </label>
          </div>
          {formOpen && canManageProducts && (
            <ProductForm
              editing={editing}
              categories={categories}
              onDone={async () => {
                closeForm();
                await loadProducts();
              }}
            />
          )}
          <ProductTable
            data={visibleProducts}
            loading={loading}
            total={lowStock ? visibleProducts.length : (products?.total ?? 0)}
            page={page}
            pageSize={products?.page_size ?? 12}
            setPage={setPage}
            onEdit={editProduct}
            onReload={loadProducts}
            canEdit={canManageProducts}
            canViewCost={canViewCost}
            canOpenProfile={canOpenProfile}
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
          onReload={loadCategories}
        />
      )}
      {activeTab === "phones" && listPhones && <PhonesPanel />}
      {activeTab === "movements" && can("tab.inventory.movements") && (
        <MovementsPanel />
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
    if (cost === null || sale === null) {
      setMessage("أدخل الأسعار بالجنيه بصورة صحيحة");
      toast.toast({
        kind: "warning",
        title: "بيانات غير مكتملة",
        message: "أدخل الأسعار بالجنيه بصورة صحيحة",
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
}) {
  const toast = useToast();
  // Row tint: inactive = grey, out of stock = red, at or below min_qty = amber.
  const rowTone = (product: Product) =>
    product.is_active !== 1
      ? "bg-slate-100 text-slate-400"
      : product.current_qty <= 0
        ? "bg-red-50"
        : product.current_qty <= product.min_qty
          ? "bg-amber-50"
          : "";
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
  const deactivate = (product: Product) => setActive(product, false);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <Card>
      {loading ? (
        <div className="py-8 text-center text-slate-500">
          {ar.common.loading}
        </div>
      ) : !data.length ? (
        <div className="py-8 text-center text-slate-500">
          {ar.inventory.noProducts}
        </div>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <th className="p-3">{ar.inventory.product}</th>
                <th className="p-3">{ar.inventory.sku}</th>
                <th className="p-3">{ar.inventory.barcode}</th>
                {canViewCost && <th className="p-3">{ar.inventory.cost}</th>}
                <th className="p-3">{ar.inventory.salePrice}</th>
                <th className="p-3">{ar.inventory.balance}</th>
                <th className="p-3">{ar.inventory.status}</th>
                {canEdit && <th className="p-3">{ar.inventory.actions}</th>}
              </tr>
            </thead>
            <tbody>
              {data.map((product) => (
                <tr key={product.id} className={`border-t ${rowTone(product)}`}>
                  <td className="p-3 font-semibold">
                    <div className="flex items-center gap-3">
                      <ProductThumbnail product={product} />
                      <span>
                        {canOpenProfile ? (
                          <ProfileCtx.Consumer>
                            {(openProfile) => (
                              <button
                                type="button"
                                onClick={() => openProfile(product.id)}
                                className="text-start font-semibold text-brand hover:underline"
                              >
                                {product.name}
                              </button>
                            )}
                          </ProfileCtx.Consumer>
                        ) : (
                          <span className="font-semibold">{product.name}</span>
                        )}
                        <span className="block text-xs font-normal text-slate-400">
                          {productTypes[product.type]} ·{" "}
                          {product.category_name || "بدون تصنيف"}
                        </span>
                      </span>
                    </div>
                  </td>
                  <td className="p-3 ltr-num">{product.sku || "—"}</td>
                  <td className="p-3 ltr-num">{product.barcode || "—"}</td>
                  {canViewCost && (
                    <td className="p-3">{formatEGP(product.cost_price)}</td>
                  )}
                  <td className="p-3">{formatEGP(product.sale_price)}</td>
                  <td
                    className={`p-3 font-bold ${product.current_qty <= 0 ? "text-red-600" : product.current_qty <= product.min_qty ? "text-amber-600" : "text-emerald-700"}`}
                  >
                    {product.current_qty}
                  </td>
                  <td className="p-3">
                    {product.is_active
                      ? ar.inventory.active
                      : ar.inventory.inactive}
                  </td>
                  {canEdit && (
                    <td className="flex gap-2 p-3">
                      <Button
                        className="h-9 px-3"
                        variant="ghost"
                        onClick={() => onEdit(product)}
                      >
                        <Pencil
                          className="ml-1 inline-block h-4 w-4"
                          aria-hidden="true"
                        />
                        {ar.inventory.edit}
                      </Button>
                      {product.is_active === 1 ? (
                        <Button
                          className="h-9 px-3"
                          variant="ghost"
                          onClick={() => void deactivate(product)}
                        >
                          {ar.inventory.deactivate}
                        </Button>
                      ) : (
                        <Button
                          className="h-9 px-3"
                          variant="ghost"
                          onClick={() => void setActive(product, true)}
                        >
                          تفعيل
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="mt-4 flex items-center justify-between text-sm">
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
        ) : !data.length ? (
          <div className="py-8 text-center text-slate-500">
            {ar.inventory.noCategories}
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
                  <td className="p-3">{category.product_count}</td>
                  <td className="p-3">
                    {category.is_active
                      ? ar.inventory.active
                      : ar.inventory.inactive}
                  </td>
                  {canManage && (
                    <td className="flex gap-2 p-3">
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

export function InventoryPage() {
  const [profileId, setProfileId] = useState<number | null>(null);
  return (
    <>
      <div className={profileId !== null ? "hidden" : ""}>
        <ProfileCtx.Provider value={setProfileId}>
          <InventoryPageInner />
        </ProfileCtx.Provider>
      </div>
      {profileId !== null && (
        <ProductProfile id={profileId} onBack={() => setProfileId(null)} />
      )}
    </>
  );
}
