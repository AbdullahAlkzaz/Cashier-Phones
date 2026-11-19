import { useEffect, useState, type ReactNode } from "react";
import { Package, Pencil, Power, X } from "lucide-react";
import { api, apiBlob, ApiRequestError } from "../lib/api";
import { useOwner } from "../lib/useOwner";
import { Button } from "../components/ui";
import { ProductForm, type Category, type Product } from "./InventoryPage";

const TYPES: Record<string, string> = {
  accessory: "إكسسوار",
  spare_part: "قطعة غيار",
};

function ProductPic({ product }: { product: Product }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    setSrc("");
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
    <div className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
      {src ? (
        <img
          src={src}
          alt={product.name}
          className="h-full w-full object-cover"
        />
      ) : (
        <Package className="h-9 w-9 text-slate-300" aria-hidden="true" />
      )}
    </div>
  );
}

export function ProductHeader({
  product,
  onChanged,
  back,
}: {
  product: Product;
  onChanged: () => void;
  back: ReactNode;
}) {
  const owner = useOwner();
  const [editing, setEditing] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    void api<Category[]>("/categories")
      .then(setCategories)
      .catch(() => undefined);
  }, []);
  const changed = () => {
    window.dispatchEvent(new Event("inventory-changed"));
    onChanged();
  };
  function startEdit() {
    void owner.request().then((ok) => {
      if (ok) setEditing(true);
    });
  }
  async function activate() {
    setMsg("");
    try {
      if (!(await owner.request())) return;
      await owner.run(() =>
        api(`/products/${product.id}/activate`, { method: "POST" }),
      );
      changed();
    } catch (e) {
      setMsg(e instanceof ApiRequestError ? e.messageAr : "تعذر تفعيل المنتج");
    }
  }
  async function deactivate() {
    if (!window.confirm("هل تريد تعطيل هذا المنتج؟")) return;
    setMsg("");
    try {
      if (!(await owner.request())) return;
      await owner.run(() =>
        api(`/products/${product.id}/deactivate`, { method: "POST" }),
      );
      changed();
    } catch (e) {
      setMsg(e instanceof ApiRequestError ? e.messageAr : "تعذر تعطيل المنتج");
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4">
        <ProductPic product={product} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-bold text-slate-900">
            {product.name}
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {TYPES[product.type] ?? product.type} ·{" "}
            {product.category_name || "بدون تصنيف"}
            {product.sku ? ` · ${product.sku}` : ""}
            {product.is_active ? "" : " · غير نشط"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editing ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditing(false)}
            >
              <X className="me-2 h-4 w-4" aria-hidden="true" />
              إغلاق التعديل
            </Button>
          ) : (
            <Button type="button" onClick={startEdit}>
              <Pencil className="me-2 h-4 w-4" aria-hidden="true" />
              تعديل المنتج
            </Button>
          )}
          {product.is_active !== 1 && (
            <Button type="button" onClick={() => void activate()}>
              <Power className="me-2 h-4 w-4" aria-hidden="true" />
              تفعيل
            </Button>
          )}
          {product.is_active === 1 && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => void deactivate()}
            >
              <Power className="me-2 h-4 w-4" aria-hidden="true" />
              تعطيل
            </Button>
          )}
          {back}
        </div>
      </div>
      {msg && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-700"
        >
          {msg}
        </div>
      )}
      {editing && (
        <ProductForm
          editing={product}
          categories={categories}
          onDone={async () => {
            setEditing(false);
            changed();
          }}
        />
      )}
    </div>
  );
}
