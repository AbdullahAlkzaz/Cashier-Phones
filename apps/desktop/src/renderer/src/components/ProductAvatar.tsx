import { Package } from "lucide-react";
import { useEffect, useState } from "react";
import { apiBlob } from "../lib/api";

/**
 * Product picture for the profile header. It asks for the thumbnail directly (the profile data
 * does not carry `thumb_path`); a product without a picture answers 404 and keeps the icon.
 */
export function ProductAvatar({ productId }: { productId: number }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    setSrc("");
    try {
      void apiBlob(`/products/${productId}/image?variant=thumb`)
        .then((blob) => {
          objectUrl = URL.createObjectURL(blob);
          if (active) setSrc(objectUrl);
        })
        .catch(() => undefined);
    } catch {
      /* keep the icon */
    }
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [productId]);
  return (
    <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-white">
      {src ? (
        <img src={src} alt="" className="h-full w-full object-cover" />
      ) : (
        <Package className="h-6 w-6 text-slate-400" aria-hidden="true" />
      )}
    </div>
  );
}
