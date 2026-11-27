import { useState } from "react";
import { Printer } from "lucide-react";
import { api, ApiRequestError } from "../../lib/api";
import { useToast } from "../../components/Toast";
import { Button, Card, Field, Input, Select } from "../../components/ui";
import { PrintPreview } from "./PrintPreview";
import { RECEIPT_PREVIEW_KEYS, STICKER_PREVIEW_KEYS, type Values } from "./shared";

const errorText = (e: unknown, fallback: string) => (e instanceof ApiRequestError ? e.messageAr : fallback);

export function PrintingTab({
  values,
  set,
  dirty,
  logoRev,
}: {
  values: Values;
  set: (key: string, value: string) => void;
  dirty: boolean;
  logoRev: number;
}) {
  const toast = useToast();
  const text = (k: string) => values[k] ?? "";
  const usb = text("receipt_printer_connection") === "usb";
  const labelUsb = text("label_printer_connection") === "usb";
  const [printing, setPrinting] = useState(false);
  const [labelPrinting, setLabelPrinting] = useState(false);

  async function testPrint() {
    if (printing) return;
    setPrinting(true);
    try {
      await api("/print/test", { method: "POST" });
      toast.toast({ kind: "success", title: "تم إرسال صفحة التجربة للطابعة", message: "" });
    } catch (e) {
      toast.toast({ kind: "error", title: "تعذرت الطباعة", message: errorText(e, "حدث خطأ أثناء الطباعة"), persistent: true });
    } finally {
      setPrinting(false);
    }
  }

  async function testLabelPrint() {
    if (labelPrinting || dirty) return;
    setLabelPrinting(true);
    try {
      await api("/print/label-test", { method: "POST" });
      toast.toast({ kind: "success", title: "تمت طباعة استيكر التجربة", message: "" });
    } catch (e) {
      toast.toast({ kind: "error", title: "تعذرت طباعة استيكر التجربة", message: errorText(e, "حدث خطأ أثناء الطباعة"), persistent: true });
    } finally {
      setLabelPrinting(false);
    }
  }

  async function calibrateLabelPaper() {
    if (labelPrinting || dirty) return;
    setLabelPrinting(true);
    try {
      await api("/print/label-calibrate", { method: "POST" });
      toast.toast({ kind: "success", title: "تم إرسال معايرة الورق للطابعة", message: "انتظر انتهاء الطابعة من المعايرة، لا شيء يُطبع" });
    } catch (e) {
      toast.toast({ kind: "error", title: "تعذرت معايرة الورق", message: errorText(e, "حدث خطأ أثناء المعايرة"), persistent: true });
    } finally {
      setLabelPrinting(false);
    }
  }

  // المسافة بين الاستيكرات: رقم من 1 إلى 10 مم
  const gapRaw = text("label_gap_mm").trim();
  const gapNum = Number(gapRaw);
  const gapError =
    gapRaw === ""
      ? "المسافة بين الاستيكرات مطلوبة"
      : !Number.isFinite(gapNum) || gapNum < 1 || gapNum > 10
        ? "المسافة بين الاستيكرات يجب أن تكون رقمًا من 1 إلى 10 مم"
        : undefined;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1fr_420px] gap-6 items-start">
      <div className="space-y-6 min-w-0">
        {/* طابعة الإيصالات */}
        <Card>
          <h2 className="text-lg font-bold mb-4">طابعة الإيصالات</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="نوع الاتصال">
              <Select value={usb ? "usb" : "lan"} onChange={(e) => set("receipt_printer_connection", e.target.value)}>
                <option value="usb">USB (اسم الطابعة على الجهاز)</option>
                <option value="lan">شبكة (IP)</option>
              </Select>
            </Field>
            {usb ? (
              <Field label="اسم الطابعة">
                <Input dir="ltr" placeholder="POS80" value={text("receipt_printer_usb_name")} onChange={(e) => set("receipt_printer_usb_name", e.target.value.trim())} />
              </Field>
            ) : (
              <>
                <Field label="عنوان الطابعة (IP)">
                  <Input dir="ltr" placeholder="192.168.1.50" value={text("receipt_printer_host")} onChange={(e) => set("receipt_printer_host", e.target.value.trim())} />
                </Field>
                <Field label="المنفذ">
                  <Input dir="ltr" inputMode="numeric" value={text("receipt_printer_port")} onChange={(e) => set("receipt_printer_port", e.target.value.replace(/\D/g, ""))} />
                </Field>
              </>
            )}
            <Field label="عرض الورق (نقطة)">
              <Select value={text("receipt_paper_dots") || "576"} onChange={(e) => set("receipt_paper_dots", e.target.value)}>
                <option value="576">576 (الافتراضي)</option>
                <option value="512">512 (لو الكلام بيتقص من الجنب)</option>
              </Select>
            </Field>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button variant="ghost" disabled={printing || dirty} onClick={() => void testPrint()}>
              <Printer className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
              {printing ? "جاري الطباعة…" : "طباعة صفحة تجربة"}
            </Button>
            {dirty && <span className="text-sm text-amber-700">احفظ التغييرات أولاً قبل الطباعة التجريبية.</span>}
          </div>
        </Card>

        {/* طابعة الاستيكر (الصيانة) */}
        <Card>
          <h2 className="text-lg font-bold mb-1">طابعة الاستيكر (الصيانة)</h2>
          <p className="text-sm text-slate-500 mb-4">طابعة الملصقات اللي بتطبع استيكر استلام الجهاز.</p>

          <h3 className="text-sm font-bold mb-3">الاتصال والمقاس</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="نوع الاتصال">
              <Select value={labelUsb ? "usb" : "lan"} onChange={(e) => set("label_printer_connection", e.target.value)}>
                <option value="usb">USB (اسم الطابعة على الجهاز)</option>
                <option value="lan">شبكة (IP)</option>
              </Select>
            </Field>
            {labelUsb ? (
              <Field label="اسم الطابعة">
                <Input dir="ltr" placeholder="Xprinter XP-233B" value={text("label_printer_usb_name")} onChange={(e) => set("label_printer_usb_name", e.target.value)} />
              </Field>
            ) : (
              <>
                <Field label="عنوان الطابعة (IP)">
                  <Input dir="ltr" placeholder="192.168.1.51" value={text("label_printer_host")} onChange={(e) => set("label_printer_host", e.target.value.trim())} />
                </Field>
                <Field label="المنفذ">
                  <Input dir="ltr" inputMode="numeric" type="number" min={1} max={65535} step={1} value={text("label_printer_port") || "9100"} onChange={(e) => set("label_printer_port", e.target.value.replace(/\D/g, ""))} />
                </Field>
              </>
            )}
            <Field label="عرض الاستيكر (مم)">
              <Input dir="ltr" inputMode="decimal" value={text("label_width_mm")} onChange={(e) => set("label_width_mm", e.target.value.replace(/[^\d.]/g, ""))} />
            </Field>
            <Field label="ارتفاع الاستيكر (مم)">
              <Input dir="ltr" inputMode="decimal" value={text("label_height_mm")} onChange={(e) => set("label_height_mm", e.target.value.replace(/[^\d.]/g, ""))} />
            </Field>
            <Field label="المسافة بين الاستيكرات (مم) (1-10)" error={gapError}>
              <Input dir="ltr" inputMode="decimal" type="number" min={1} max={10} step={0.5} value={text("label_gap_mm")} onChange={(e) => set("label_gap_mm", e.target.value.replace(/[^\d.]/g, ""))} />
            </Field>
          </div>

          <h3 className="text-sm font-bold mt-5 mb-3">الجودة والإزاحة</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="كثافة الطباعة (0-15)">
              <Input dir="ltr" inputMode="numeric" type="number" min={0} max={15} step={1} value={text("label_density") || "8"} onChange={(e) => set("label_density", e.target.value)} />
            </Field>
            <Field label="سرعة الطباعة (1-6)">
              <Input dir="ltr" inputMode="numeric" type="number" min={1} max={6} step={1} value={text("label_speed") || "4"} onChange={(e) => set("label_speed", e.target.value)} />
            </Field>
            <Field label="اتجاه الاستيكر">
              <Select value={text("label_direction") === "1" ? "1" : "0"} onChange={(e) => set("label_direction", e.target.value)}>
                <option value="0">اتجاه عادي</option>
                <option value="1">اتجاه معكوس</option>
              </Select>
            </Field>
            <Field label="إزاحة أفقية (نقطة، من -80 إلى 80)">
              <Input dir="ltr" inputMode="numeric" type="number" min={-80} max={80} step={1} value={text("label_offset_x")} onChange={(e) => set("label_offset_x", e.target.value)} />
            </Field>
            <Field label="إزاحة رأسية (نقطة، من -80 إلى 80)">
              <Input dir="ltr" inputMode="numeric" type="number" min={-80} max={80} step={1} value={text("label_offset_y")} onChange={(e) => set("label_offset_y", e.target.value)} />
            </Field>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button variant="ghost" disabled={labelPrinting || dirty} onClick={() => void testLabelPrint()}>
              <Printer className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
              {labelPrinting ? "جاري الطباعة…" : "طباعة استيكر تجربة"}
            </Button>
            <Button variant="ghost" disabled={labelPrinting || dirty} onClick={() => void calibrateLabelPaper()}>
              {labelPrinting ? "جاري المعايرة…" : "معايرة الورق"}
            </Button>
            {dirty && <span className="text-sm text-amber-700">احفظ التغييرات أولاً قبل الطباعة التجريبية.</span>}
          </div>
        </Card>
      </div>

      {/* معاينة مباشرة: الإيصال + الاستيكر */}
      <div className="space-y-6 xl:sticky xl:top-4">
        <PrintPreview kind="receipt" title="معاينة الإيصال" values={values} keys={RECEIPT_PREVIEW_KEYS} widthPx={receiptWidth(values)} rev={logoRev} />
        <PrintPreview kind="sticker" title="معاينة الاستيكر" values={values} keys={STICKER_PREVIEW_KEYS} />
      </div>
    </div>
  );
}

function receiptWidth(values: Values): number {
  const n = Number(values.receipt_paper_dots);
  return Number.isInteger(n) && n >= 256 && n <= 832 ? n : 576;
}
