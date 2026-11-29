import { useEffect, useRef, useState } from "react";
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Gauge, Move, Printer, RotateCw, Ruler, Usb, Plug,
} from "lucide-react";
import { api, ApiRequestError } from "../../lib/api";
import { usePermissions } from "../../lib/usePermissions";
import { useToast } from "../../components/Toast";
import { Button, Field, Input, Select } from "../../components/ui";
import { SectionCard } from "../../components/SectionCard";
import { PrintPreview } from "./PrintPreview";
import { KEYS, type Values } from "./shared";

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
  const { can } = usePermissions();
  const canTest = can("action.print.test");
  const canCalibrate = can("action.print.calibrate");
  const canPreview = can("action.print.preview");
  const text = (k: string) => values[k] ?? "";
  const usb = text("receipt_printer_connection") === "usb";
  const labelUsb = text("label_printer_connection") === "usb";
  const [printing, setPrinting] = useState(false);
  const [labelPrinting, setLabelPrinting] = useState(false);

  async function testPrint() {
    if (printing || !canTest) return;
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
    if (labelPrinting || dirty || !canCalibrate) return;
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
    if (labelPrinting || dirty || !canCalibrate) return;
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

  const gapRaw = text("label_gap_mm").trim();
  const gapNum = Number(gapRaw);
  const gapError =
    gapRaw === ""
      ? "المسافة بين الاستيكرات مطلوبة"
      : !Number.isFinite(gapNum) || gapNum < 1 || gapNum > 10
        ? "المسافة بين الاستيكرات يجب أن تكون رقمًا من 1 إلى 10 مم"
        : undefined;

  const num = (k: string, fb: number) => {
    const n = Number(text(k));
    return Number.isFinite(n) ? n : fb;
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_420px] gap-4 lg:gap-6">
      {/* إعدادات (تحدد ارتفاع الصف) */}
      <div className="order-2 lg:order-1 space-y-4 min-w-0">
        {/* طابعة الإيصالات */}
        <SectionCard icon={Printer} title="طابعة الإيصالات" helper="طباعة الفواتير والإيصالات (80 مم)." >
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
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {canTest && (
              <Button variant="ghost" disabled={printing || dirty} onClick={() => void testPrint()}>
                <Printer className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
                {printing ? "جاري الطباعة…" : "طباعة صفحة تجربة"}
              </Button>
            )}
            {canTest && <p className="text-xs text-slate-500">احفظ التغييرات أولاً، ثم اطبع صفحة تجربة للتأكد.</p>}
          </div>
          {dirty && <p className="text-sm text-amber-700">احفظ التغييرات أولاً قبل الطباعة التجريبية.</p>}
        </SectionCard>

        {/* طابعة الاستيكر: 2x2 */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 1) الاتصال */}
          <SectionCard icon={labelUsb ? Usb : Plug} title="الاتصال" helper="USB أو شبكة (IP) لطابعة الاستيكر.">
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
          </SectionCard>

          {/* 2) مقاس الورق */}
          <SectionCard icon={Ruler} title="مقاس الورق" helper="أبعاد الاستيكر والفراغ بينه بالمليمتر.">
            <div className="grid grid-cols-2 gap-3">
              <Field label="عرض (مم)">
                <Input dir="ltr" inputMode="decimal" value={text("label_width_mm")} onChange={(e) => set("label_width_mm", e.target.value.replace(/[^\d.]/g, ""))} />
              </Field>
              <Field label="ارتفاع (مم)">
                <Input dir="ltr" inputMode="decimal" value={text("label_height_mm")} onChange={(e) => set("label_height_mm", e.target.value.replace(/[^\d.]/g, ""))} />
              </Field>
            </div>
            <Field label="المسافة بين الاستيكرات (مم) (1-10)" error={gapError}>
              <Input dir="ltr" inputMode="decimal" type="number" min={1} max={10} step={0.5} value={text("label_gap_mm")} onChange={(e) => set("label_gap_mm", e.target.value.replace(/[^\d.]/g, ""))} />
            </Field>
            <PaperDiagram w={num("label_width_mm", 30)} h={num("label_height_mm", 40)} gap={num("label_gap_mm", 2)} />
          </SectionCard>

          {/* 3) جودة الطباعة */}
          <SectionCard icon={Gauge} title="جودة الطباعة" helper="كثافة أعلى = أغمق. سرعة أقل = أوضح.">
            <Stepper label="كثافة الطباعة (0-15)" value={intNum(text("label_density"), 8)} min={0} max={15} onChange={(v) => set("label_density", String(v))} hint="كثافة أعلى = أغمق" />
            <Stepper label="سرعة الطباعة (1-6)" value={intNum(text("label_speed"), 4)} min={1} max={6} onChange={(v) => set("label_speed", String(v))} hint="سرعة أقل = أوضح" />
          </SectionCard>

          {/* 4) ضبط المكان */}
          <SectionCard icon={Move} title="ضبط المكان" helper="حرّك الاستيكر داخل الورقة (نقطة/ضغطة؛ اضغط مطولًا). المعاينة تتحرك.">
            <NudgeField label="إزاحة أفقية (-80..80)" value={intNum(text("label_offset_x"), 0)} onChange={(v) => set("label_offset_x", String(v))} axis="x" />
            <NudgeField label="إزاحة رأسية (-80..80)" value={intNum(text("label_offset_y"), 0)} onChange={(v) => set("label_offset_y", String(v))} axis="y" />
            <div>
              <span className="block mb-1.5 text-[13px] font-semibold text-slate-600">اتجاه الاستيكر</span>
              <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden" role="radiogroup" aria-label="اتجاه الاستيكر">
                {(["0", "1"] as const).map((v) => {
                  const active = (text("label_direction") === "1" ? "1" : "0") === v;
                  return (
                    <button key={v} type="button" role="radio" aria-checked={active} onClick={() => set("label_direction", v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm ${active ? "bg-brand text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}>
                      <RotateCw className="h-4 w-4" aria-hidden="true" />
                      {v === "0" ? "اتجاه عادي" : "اتجاه معكوس"}
                    </button>
                  );
                })}
              </div>
            </div>
          </SectionCard>
        </div>

        {/* إجراءات */}
        {canCalibrate && (
          <div className="flex flex-wrap items-start gap-4 pt-1">
            <div className="flex flex-col gap-1">
              <Button variant="ghost" disabled={labelPrinting || dirty} onClick={() => void testLabelPrint()}>
                <Printer className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
                {labelPrinting ? "جاري الطباعة…" : "طباعة استيكر تجربة"}
              </Button>
              <p className="text-xs text-slate-500 max-w-[220px]">اطبع استيكرًا حقيقيًا للتأكد من المقاس والضبط (احفظ أولاً).</p>
            </div>
            <div className="flex flex-col gap-1">
              <Button variant="ghost" disabled={labelPrinting || dirty} onClick={() => void calibrateLabelPaper()}>
                <Ruler className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
                {labelPrinting ? "جاري المعايرة…" : "معايرة الورق"}
              </Button>
              <p className="text-xs text-slate-500 max-w-[220px]">أعد قياس الفراغ بعد تغيير الورق (لا شيء يُطبع).</p>
            </div>
          </div>
        )}
        {dirty && (canTest || canCalibrate) && <p className="text-sm text-amber-700">احفظ التغييرات أولاً قبل الطباعة التجريبية.</p>}
      </div>

      {/* معاينة: لا تضيف ارتفاعًا؛ الارتفاع من عمود الإعدادات فقط. الاستيكر أعلى، الإيصال أسفل flex-1. */}
      {canPreview && (
        <div className="order-1 lg:order-2 relative min-w-0" data-preview-col>
          <div className="flex flex-col gap-4 lg:absolute inset-0">
            <PrintPreview kind="sticker" title="معاينة الاستيكر" values={values} keys={KEYS} className="flex-none max-h-[60vh] lg:max-h-none" />
            <PrintPreview kind="receipt" title="معاينة الإيصال" values={values} keys={KEYS} rev={logoRev} className="flex-1 min-h-0 max-h-[60vh] lg:max-h-none" />
          </div>
        </div>
      )}
    </div>
  );
}

function intNum(v: string, fb: number): number {
  const n = Number(v);
  return Number.isInteger(n) ? n : fb;
}

function PaperDiagram({ w, h, gap }: { w: number; h: number; gap: number }) {
  const scale = Math.min(44 / Math.max(w, 1), 44 / Math.max(h, 1), 2);
  const rw = Math.max(8, w * scale);
  const rh = Math.max(8, h * scale);
  const gpx = Math.max(2, gap * scale);
  return (
    <svg width={rw + gpx + 8} height={rh + 8} viewBox={`0 0 ${rw + gpx + 8} ${rh + 8}`} aria-label="مقاس الورق" role="img" className="mx-auto block">
      <rect x={2} y={4} width={rw} height={rh} fill="none" stroke="#0ea5e9" strokeWidth={1.5} rx={2} />
      <rect x={rw + 4} y={4} width={gpx} height={rh} fill="none" stroke="#94a3b8" strokeDasharray="2 2" strokeWidth={1} />
      <text x={rw / 2 + 2} y={rh / 2 + 8} fontSize={8} textAnchor="middle" fill="#0369a1">{trim(w)}×{trim(h)}</text>
    </svg>
  );
}
function trim(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function Stepper({
  label, value, min, max, onChange, hint,
}: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; hint?: string }) {
  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  return (
    <div className="w-44">
      <span className="block mb-1.5 text-[13px] font-semibold text-slate-600">{label}</span>
      <div className="inline-flex items-center rounded-lg border border-slate-200 overflow-hidden">
        <button type="button" aria-label="تقليل" className="px-3 py-2 hover:bg-slate-50" onClick={() => onChange(clamp(value - 1))}>−</button>
        <input dir="ltr" inputMode="numeric" type="number" min={min} max={max} step={1} value={value}
          onChange={(e) => onChange(clamp(Number(e.target.value) || min))} className="w-14 border-x border-slate-200 py-2 text-center outline-none" />
        <button type="button" aria-label="زيادة" className="px-3 py-2 hover:bg-slate-50" onClick={() => onChange(clamp(value + 1))}>+</button>
      </div>
      {hint && <p className="mt-1 text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

function NudgeField({
  label, value, onChange, axis,
}: { label: string; value: number; onChange: (v: number) => void; axis: "x" | "y" }) {
  const valueRef = useRef(value);
  valueRef.current = value;
  const timer = useRef<number | null>(null);
  const clamp = (v: number) => Math.max(-80, Math.min(80, v));
  const stop = () => { if (timer.current !== null) window.clearInterval(timer.current); timer.current = null; };
  const apply = (delta: number) => { const next = clamp(valueRef.current + delta); valueRef.current = next; onChange(next); };
  const startRepeat = (delta: number) => { apply(delta); stop(); timer.current = window.setInterval(() => apply(delta), 120); };
  useEffect(() => () => stop(), []);
  const Minus = axis === "x" ? ArrowLeft : ArrowUp;
  const Plus = axis === "x" ? ArrowRight : ArrowDown;
  return (
    <div className="w-56">
      <span className="block mb-1.5 text-[13px] font-semibold text-slate-600">{label}</span>
      <div className="flex items-center gap-2">
        <button type="button" aria-label="تقليل" className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 hover:bg-slate-50 grid place-items-center"
          onPointerDown={() => startRepeat(-1)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}><Minus className="h-4 w-4" aria-hidden="true" /></button>
        <input dir="ltr" inputMode="numeric" type="number" min={-80} max={80} step={1} value={value}
          onChange={(e) => { const next = clamp(Number(e.target.value) || 0); valueRef.current = next; onChange(next); }} className="w-14 rounded-lg border border-slate-200 py-2 text-center outline-none" />
        <button type="button" aria-label="زيادة" className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 hover:bg-slate-50 grid place-items-center"
          onPointerDown={() => startRepeat(1)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}><Plus className="h-4 w-4" aria-hidden="true" /></button>
        <Button variant="ghost" className="h-9 px-2 text-xs" onClick={() => { valueRef.current = 0; onChange(0); }}>إعادة الضبط</Button>
      </div>
    </div>
  );
}
