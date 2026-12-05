import { ImagePlus, Trash2 } from "lucide-react";
import { Button, Field, Input, Select } from "../../components/ui";
import { SectionCard } from "../../components/SectionCard";
import { WhatsAppAction } from "../../components/PhoneNumber";
import { Image as ImageIcon, Store, QrCode } from "lucide-react";
import type { Values } from "./shared";

export function ShopTab({
  values,
  set,
  canLogo,
  logo,
}: {
  values: Values;
  set: (key: string, value: string) => void;
  canLogo: boolean;
  logo: {
    url: string | null;
    path: string;
    busy: boolean;
    onPick: () => void;
    onRemove: () => void;
    fileInput: React.RefObject<HTMLInputElement | null>;
    onFile: (file: File) => void;
    rev: number;
  };
}) {
  const text = (k: string) => values[k] ?? "";
  const qrOn = text("qr_enabled") === "1";

  return (
    <div className="w-full">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* شعار المحل */}
        {canLogo && (
          <div className="xl:col-span-2">
          <SectionCard icon={ImageIcon} title="شعار المحل" helper="يظهر أعلى الإيصال فوق اسم المحل. الطابعة أبيض وأسود، فالأفضل شعار بألوان غامقة وخلفية بيضاء. PNG أو JPG أو WebP.">

            <div className="flex flex-wrap items-center gap-4">
              <div className="flex h-40 w-64 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed border-slate-300 bg-white p-3">
                {logo.url ? (
                  <img
                    src={logo.url}
                    alt="شعار المحل"
                    className="block max-h-full max-w-full"
                    style={{ objectFit: "contain", filter: "grayscale(1)" }}
                  />
                ) : (
                  <span className="text-sm text-slate-400">لا يوجد شعار</span>
                )}
              </div>
              <div className="flex flex-wrap gap-3">
                <input
                  ref={logo.fileInput}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) logo.onFile(f);
                  }}
                />
                <Button variant="ghost" disabled={logo.busy} onClick={logo.onPick}>
                  <ImagePlus className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
                  {logo.busy ? "جاري الرفع…" : logo.path ? "تغيير الشعار" : "اختيار شعار"}
                </Button>
                {logo.path && (
                  <Button variant="ghost" disabled={logo.busy} onClick={logo.onRemove}>
                    <Trash2 className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
                    حذف الشعار
                  </Button>
                )}
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-500">رفع الشعار أو حذفه ينفذ فورًا، ولا يحتاج "حفظ التغييرات". شكله النهائي على الورق تراه في معاينة الإيصال بتاب الطباعة.</p>
          </SectionCard>
          </div>
        )}

        {/* بيانات المحل */}
        <SectionCard icon={Store} title="بيانات المحل" helper="العنوان والتليفونات تظهر آخر الإيصال.">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Field label="اسم المحل">
              <Input value={text("shop_name")} maxLength={120} onChange={(e) => set("shop_name", e.target.value)} />
            </Field>
            <Field label="العنوان">
              <Input value={text("shop_address")} onChange={(e) => set("shop_address", e.target.value)} />
            </Field>
            <Field label="تليفون 1">
              <div className="flex items-center gap-2">
                <Input dir="ltr" value={text("shop_phone")} onChange={(e) => set("shop_phone", e.target.value)} />
                <WhatsAppAction value={text("shop_phone")} />
              </div>
            </Field>
            <Field label="تليفون 2 (اختياري)">
              <div className="flex items-center gap-2">
                <Input dir="ltr" value={text("shop_phone2")} onChange={(e) => set("shop_phone2", e.target.value)} />
                <WhatsAppAction value={text("shop_phone2")} />
              </div>
            </Field>
            <Field label="نص أسفل الإيصال">
              <Input value={text("receipt_footer")} onChange={(e) => set("receipt_footer", e.target.value)} />
            </Field>
            <Field label="نص الضمان (اختياري)">
              <Input value={text("warranty_text")} onChange={(e) => set("warranty_text", e.target.value)} />
            </Field>
          </div>
        </SectionCard>

        {/* QR على الإيصال */}
        <SectionCard icon={QrCode} title="QR على الإيصال" helper="رابط واتساب أو فيسبوك أو الخريطة. يظهر فقط لو مفعّل والرابط مكتوب.">
          <div className="grid grid-cols-1 gap-3">
            <Field label="الحالة">
              <Select value={qrOn ? "1" : "0"} onChange={(e) => set("qr_enabled", e.target.value)}>
                <option value="0">مغلق</option>
                <option value="1">مفعّل</option>
              </Select>
            </Field>
            {qrOn && (
              <>
                <Field label="الرابط أو النص">
                  <Input dir="ltr" value={text("qr_value")} onChange={(e) => set("qr_value", e.target.value)} />
                </Field>
                <Field label="الكلمة تحت الـ QR">
                  <Input value={text("qr_caption")} onChange={(e) => set("qr_caption", e.target.value)} />
                </Field>
              </>
            )}
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
