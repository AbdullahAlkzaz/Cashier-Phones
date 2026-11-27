import { ImagePlus, Trash2 } from "lucide-react";
import { Button, Card, Field, Input, Select } from "../../components/ui";
import { PrintPreview } from "./PrintPreview";
import { RECEIPT_PREVIEW_KEYS, type Values } from "./shared";

export function ShopTab({
  values,
  set,
  logo,
}: {
  values: Values;
  set: (key: string, value: string) => void;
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
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-6 items-start">
      <div className="space-y-6 min-w-0">
        {/* شعار المحل */}
        <Card>
          <h2 className="text-lg font-bold mb-1">شعار المحل</h2>
          <p className="text-sm text-slate-500 mb-4">
            يظهر أعلى الإيصال فوق اسم المحل. الطابعة أبيض وأسود، فالأفضل شعار بألوان غامقة وخلفية بيضاء. PNG أو JPG أو WebP.
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <div className="grid h-32 w-56 shrink-0 place-items-center overflow-hidden rounded-xl border border-dashed border-slate-300 bg-white p-2">
              {logo.url ? (
                <img src={logo.url} alt="شعار المحل" className="h-full w-full object-contain" style={{ filter: "grayscale(1) contrast(100)" }} />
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
          <p className="mt-3 text-xs text-slate-500">رفع الشعار أو حذفه ينفذ فورًا ويحتاج كلمة سر المالك، ولا يحتاج "حفظ التغييرات".</p>
        </Card>

        {/* بيانات المحل */}
        <Card>
          <h2 className="text-lg font-bold mb-4">بيانات المحل (العنوان والتليفونات تظهر آخر الإيصال)</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Field label="اسم المحل">
              <Input value={text("shop_name")} maxLength={120} onChange={(e) => set("shop_name", e.target.value)} />
            </Field>
            <Field label="العنوان">
              <Input value={text("shop_address")} onChange={(e) => set("shop_address", e.target.value)} />
            </Field>
            <Field label="تليفون 1">
              <Input dir="ltr" value={text("shop_phone")} onChange={(e) => set("shop_phone", e.target.value)} />
            </Field>
            <Field label="تليفون 2 (اختياري)">
              <Input dir="ltr" value={text("shop_phone2")} onChange={(e) => set("shop_phone2", e.target.value)} />
            </Field>
            <Field label="نص أسفل الإيصال">
              <Input value={text("receipt_footer")} onChange={(e) => set("receipt_footer", e.target.value)} />
            </Field>
            <Field label="نص الضمان (اختياري)">
              <Input value={text("warranty_text")} onChange={(e) => set("warranty_text", e.target.value)} />
            </Field>
          </div>
        </Card>

        {/* QR على الإيصال */}
        <Card>
          <h2 className="text-lg font-bold mb-1">QR على الإيصال</h2>
          <p className="text-sm text-slate-500 mb-4">رابط واتساب أو فيسبوك أو الخريطة. يظهر فقط لو مفعّل والرابط مكتوب.</p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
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
        </Card>
      </div>

      {/* معاينة الإيصال بجانب بيانات المحل */}
      <div className="lg:sticky lg:top-4">
        <PrintPreview kind="receipt" title="معاينة الإيصال" values={values} keys={RECEIPT_PREVIEW_KEYS} widthPx={receiptWidth(values)} rev={logo.rev} />
      </div>
    </div>
  );
}

function receiptWidth(values: Values): number {
  const n = Number(values.receipt_paper_dots);
  return Number.isInteger(n) && n >= 256 && n <= 832 ? n : 576;
}
