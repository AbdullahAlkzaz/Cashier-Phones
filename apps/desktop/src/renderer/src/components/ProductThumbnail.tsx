import { useEffect, useState } from "react";
import { apiBlob } from "../lib/api";

/** Product thumbnail. Needs `thumb_path` on the product; fetched with auth headers. */
export function ProductThumbnail({
  product,
  className = "h-12 w-12",
}: {
  product: { id: number; name: string; thumb_path?: string | null };
  className?: string;
}) {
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
    <div
      className={`grid shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 ${className}`}
    >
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
