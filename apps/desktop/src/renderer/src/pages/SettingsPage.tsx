import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, Printer, Save, Settings as SettingsIcon, Trash2 } from "lucide-react";
import { api, apiBlob, apiMultipart, ApiRequestError } from "../lib/api";
import { useOwner } from "../lib/useOwner";
import { useToast } from "../components/Toast";
import { Button, Card, Field, Input, Select } from "../components/ui";

type Values = Record<string, string>;

const KEYS = [
  "shop_name",
  "shop_phone",
  "shop_phone2",
  "shop_address",
  "receipt_footer",
  "warranty_text",
  "qr_enabled",
  "qr_value",
  "qr_caption",
  "receipt_printer_connection",
  "receipt_printer_host",
  "receipt_printer_port",
  "receipt_printer_usb_name",
  "receipt_paper_dots",
  "label_printer_connection",
  "label_printer_host",
  "label_printer_port",
  "label_printer_usb_name",
  "label_width_mm",
  "label_height_mm",
  "label_gap_mm",
  "label_density",
  "label_speed",
  "label_direction",
  "label_offset_x",
  "label_offset_y",
] as const;

const errorText = (e: unknown, fallback: string) =>
  e instanceof ApiRequestError ? e.messageAr : fallback;

export function SettingsPage() {
  const owner = useOwner();
  const toast = useToast();
  const [saved, setSaved] = useState<Values | null>(null);
  const [form, setForm] = useState<Values>({});
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [labelPrinting, setLabelPrinting] = useState(false);
  const [logoPath, setLogoPath] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Preview: fetched with auth headers, so it must be a blob URL (not a plain <img src>).
  useEffect(() => {
    let revoked = false;
    let url: string | null = null;
    if (!logoPath) {
      setLogoUrl(null);
      return;
    }
    apiBlob("/settings/logo")
      .then((blob) => {
        if (revoked) return;
        url = URL.createObjectURL(blob);
        setLogoUrl(url);
      })
      .catch(() => setLogoUrl(null));
    return () => {
      revoked = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [logoPath]);

  async function uploadLogo(file: File) {
    if (logoBusy) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      toast.toast({ kind: "error", title: "نوع الملف غير مدعوم", message: "اختر صورة PNG أو JPG أو WebP", persistent: true });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.toast({ kind: "error", title: "الصورة كبيرة", message: "الحد الأقصى 5 ميجابايت", persistent: true });
      return;
    }
    setLogoBusy(true);
    try {
      const r = await owner.run(() => apiMultipart<{ logo_path: string }>("/settings/logo", file));
      setLogoPath(r.logo_path);
      toast.toast({ kind: "success", title: "تم حفظ الشعار", message: "" });
    } catch (e) {
      toast.toast({ kind: "error", title: "تعذر حفظ الشعار", message: errorText(e, "حدث خطأ"), persistent: true });
    } finally {
      setLogoBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function removeLogo() {
    if (logoBusy || !window.confirm("حذف الشعار من الإيصال؟")) return;
    setLogoBusy(true);
    try {
      await owner.run(() => api("/settings/logo", { method: "DELETE" }));
      setLogoPath("");
      toast.toast({ kind: "success", title: "تم حذف الشعار", message: "" });
    } catch (e) {
      toast.toast({ kind: "error", title: "تعذر حذف الشعار", message: errorText(e, "حدث خطأ"), persistent: true });
    } finally {
      setLogoBusy(false);
    }
  }

  async function load() {
    setLoadError("");
    try {
      const s = await api<Values>("/settings");
      const values = Object.fromEntries(KEYS.map((k) => [k, s[k] ?? ""]));
      setSaved(values);
      setForm(values);
      setLogoPath(s.logo_path ?? "");
    } catch (e) {
      setLoadError(errorText(e, "تعذر تحميل الإعدادات"));
    }
  }
  useEffect(() => {
    void load();
  }, []);

  const changes = useMemo(
    () =>
      saved
        ? Object.fromEntries(KEYS.filter((k) => form[k] !== saved[k]).map((k) => [k, form[k] ?? ""]))
        : {},
    [form, saved],
  );
  const dirty = Object.keys(changes).length > 0;
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const text = (k: string) => form[k] ?? "";

  async function save() {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      await owner.run(() => api("/settings", { method: "PUT", body: changes }));
      setSaved({ ...form });
      toast.toast({ kind: "success", title: "تم حفظ الإعدادات", message: "" });
    } catch (e) {
      toast.toast({ kind: "error", title: "تعذر حفظ الإعدادات", message: errorText(e, "حدث خطأ"), persistent: true });
    } finally {
      setSaving(false);
    }
  }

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

  if (loadError)
    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 p-4">{loadError}</div>
        <Button onClick={() => void load()}>إعادة المحاولة</Button>
      </div>
    );
  if (!saved) return <div className="py-8 text-center text-slate-500">جاري التحميل…</div>;

  const usb = text("receipt_printer_connection") === "usb";
  const labelUsb = text("label_printer_connection") === "usb";
  async function testLabelPrint() {
    if (labelPrinting || dirty) return;
    setLabelPrinting(true);
    try {
      await api("/print/label-test", { method: "POST" });
      toast.toast({ kind: "success", title: "تمت طباعة استيكر التجربة", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذرت طباعة استيكر التجربة",
        message: errorText(e, "حدث خطأ أثناء الطباعة"),
        persistent: true,
      });
    } finally {
      setLabelPrinting(false);
    }
  }
  // المسافة بين الاستيكرات: رقم من 1 إلى 10 مم (مثل مخطط الطباعة)
  const gapRaw = text("label_gap_mm").trim();
  const gapNum = Number(gapRaw);
  const gapError =
    gapRaw === ""
      ? "المسافة بين الاستيكرات مطلوبة"
      : !Number.isFinite(gapNum) || gapNum < 1 || gapNum > 10
        ? "المسافة بين الاستيكرات يجب أن تكون رقمًا من 1 إلى 10 مم"
        : undefined;
  async function calibrateLabelPaper() {
    if (labelPrinting || dirty) return;
    setLabelPrinting(true);
    try {
      await api("/print/label-calibrate", { method: "POST" });
      toast.toast({ kind: "success", title: "تم إرسال معايرة الورق للطابعة", message: "انتظر انتهاء الطابعة من المعايرة، لا شيء يُطبع" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذرت معايرة الورق",
        message: errorText(e, "حدث خطأ أثناء المعايرة"),
        persistent: true,
      });
    } finally {
      setLabelPrinting(false);
    }
  }
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <SettingsIcon className="h-7 w-7 text-brand" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-bold">الإعدادات</h1>
            <p className="text-slate-500 mt-1">بيانات المحل على الفاتورة وإعدادات الطابعة</p>
          </div>
        </div>
        <Button variant="success" disabled={!dirty || saving} onClick={() => void save()}>
          <Save className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
          {saving ? "جاري الحفظ…" : "حفظ التغييرات"}
        </Button>
      </div>

      <Card>
        <h2 className="text-lg font-bold mb-1">شعار المحل</h2>
        <p className="text-sm text-slate-500 mb-4">
          يظهر أعلى الإيصال فوق اسم المحل. الطابعة أبيض وأسود، فالأفضل شعار بألوان غامقة وخلفية بيضاء. PNG أو JPG أو WebP.
        </p>
        <div className="flex flex-wrap items-center gap-4">
          <div className="grid h-32 w-56 place-items-center overflow-hidden rounded-xl border border-dashed border-slate-300 bg-white">
            {logoUrl ? (
              // Approximation of what the thermal printer prints (black/white only).
              <img src={logoUrl} alt="شعار المحل" className="max-h-full max-w-full" style={{ filter: "grayscale(1) contrast(100)" }} />
            ) : (
              <span className="text-sm text-slate-400">لا يوجد شعار</span>
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadLogo(f);
              }}
            />
            <Button variant="ghost" disabled={logoBusy} onClick={() => fileRef.current?.click()}>
              <ImagePlus className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
              {logoBusy ? "جاري الرفع…" : logoPath ? "تغيير الشعار" : "اختيار شعار"}
            </Button>
            {logoPath && (
              <Button variant="ghost" disabled={logoBusy} onClick={() => void removeLogo()}>
                <Trash2 className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
                حذف الشعار
              </Button>
            )}
          </div>
        </div>
        <p className="mt-3 text-xs text-slate-500">رفع الشعار أو حذفه ينفذ فورًا ويحتاج كلمة سر المالك، ولا يحتاج "حفظ التغييرات".</p>
      </Card>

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
          <Field label="تليفون 2">
            <Input dir="ltr" value={text("shop_phone2")} onChange={(e) => set("shop_phone2", e.target.value)} />
          </Field>
          <Field label="نص أسفل الإيصال">
            <Input value={text("receipt_footer")} onChange={(e) => set("receipt_footer", e.target.value)} />
          </Field>
          <Field label="نص الضمان (يظهر على الإيصال)">
            <Input value={text("warranty_text")} onChange={(e) => set("warranty_text", e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-bold mb-1">QR على الإيصال</h2>
        <p className="text-sm text-slate-500 mb-4">رابط واتساب أو فيسبوك أو الخريطة. يظهر فقط لو مفعّل والرابط مكتوب.</p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="الحالة">
            <Select value={text("qr_enabled") === "1" ? "1" : "0"} onChange={(e) => set("qr_enabled", e.target.value)}>
              <option value="0">مغلق</option>
              <option value="1">مفعّل</option>
            </Select>
          </Field>
          <Field label="الرابط أو النص">
            <Input dir="ltr" value={text("qr_value")} onChange={(e) => set("qr_value", e.target.value)} />
          </Field>
          <Field label="الكلمة تحت الـ QR">
            <Input value={text("qr_caption")} onChange={(e) => set("qr_caption", e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-bold mb-4">طابعة الإيصالات</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="نوع الاتصال">
            <Select
              value={usb ? "usb" : "lan"}
              onChange={(e) => set("receipt_printer_connection", e.target.value)}
            >
              <option value="usb">USB (اسم الطابعة على الجهاز)</option>
              <option value="lan">شبكة (IP)</option>
            </Select>
          </Field>
          {usb ? (
            <Field label="اسم الطابعة (حروف إنجليزية وأرقام فقط)">
              <Input
                dir="ltr"
                placeholder="POS80"
                value={text("receipt_printer_usb_name")}
                onChange={(e) => set("receipt_printer_usb_name", e.target.value.trim())}
              />
            </Field>
          ) : (
            <>
              <Field label="عنوان الطابعة (IP)">
                <Input
                  dir="ltr"
                  placeholder="192.168.1.50"
                  value={text("receipt_printer_host")}
                  onChange={(e) => set("receipt_printer_host", e.target.value.trim())}
                />
              </Field>
              <Field label="المنفذ">
                <Input
                  dir="ltr"
                  inputMode="numeric"
                  value={text("receipt_printer_port")}
                  onChange={(e) => set("receipt_printer_port", e.target.value.replace(/\D/g, ""))}
                />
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

      <Card>
        <h2 className="text-lg font-bold mb-1">طابعة الاستيكر (الصيانة)</h2>
        <p className="text-sm text-slate-500 mb-4">طابعة الملصقات اللي بتطبع استيكر استلام الجهاز.</p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="نوع الاتصال">
            <Select
              value={labelUsb ? "usb" : "lan"}
              onChange={(e) => set("label_printer_connection", e.target.value)}
            >
              <option value="usb">USB (اسم الطابعة على الجهاز)</option>
              <option value="lan">شبكة (IP)</option>
            </Select>
          </Field>
          {labelUsb ? (
            <Field label="اسم الطابعة">
              <Input
                dir="ltr"
                placeholder="Xprinter XP-233B"
                value={text("label_printer_usb_name")}
                onChange={(e) => set("label_printer_usb_name", e.target.value)}
              />
            </Field>
          ) : (
            <>
              <Field label="عنوان الطابعة (IP)">
                <Input
                  dir="ltr"
                  placeholder="192.168.1.51"
                  value={text("label_printer_host")}
                  onChange={(e) => set("label_printer_host", e.target.value.trim())}
                />
              </Field>
              <Field label="المنفذ">
                <Input
                  dir="ltr"
                  inputMode="numeric"
                  type="number"
                  min={1}
                  max={65535}
                  step={1}
                  value={text("label_printer_port") || "9100"}
                  onChange={(e) => set("label_printer_port", e.target.value.replace(/\D/g, ""))}
                />
              </Field>
            </>
          )}
          <Field label="عرض الاستيكر (مم)">
            <Input
              dir="ltr"
              inputMode="decimal"
              value={text("label_width_mm")}
              onChange={(e) => set("label_width_mm", e.target.value.replace(/[^\d.]/g, ""))}
            />
          </Field>
          <Field label="ارتفاع الاستيكر (مم)">
            <Input
              dir="ltr"
              inputMode="decimal"
              value={text("label_height_mm")}
              onChange={(e) => set("label_height_mm", e.target.value.replace(/[^\d.]/g, ""))}
            />
          </Field>
          <Field label="المسافة بين الاستيكرات (مم) (1-10)" error={gapError}>
            <Input
              dir="ltr"
              inputMode="decimal"
              type="number"
              min={1}
              max={10}
              step={0.5}
              value={text("label_gap_mm")}
              onChange={(e) => set("label_gap_mm", e.target.value.replace(/[^\d.]/g, ""))}
            />
          </Field>
          <Field label="كثافة الطباعة (0-15)">
            <Input
              dir="ltr"
              inputMode="numeric"
              type="number"
              min={0}
              max={15}
              step={1}
              value={text("label_density") || "8"}
              onChange={(e) => set("label_density", e.target.value)}
            />
          </Field>
          <Field label="سرعة الطباعة (1-6)">
            <Input
              dir="ltr"
              inputMode="numeric"
              type="number"
              min={1}
              max={6}
              step={1}
              value={text("label_speed") || "4"}
              onChange={(e) => set("label_speed", e.target.value)}
            />
          </Field>
          <Field label="اتجاه الاستيكر">
            <Select value={text("label_direction") === "1" ? "1" : "0"} onChange={(e) => set("label_direction", e.target.value)}>
              <option value="0">اتجاه عادي</option>
              <option value="1">اتجاه معكوس</option>
            </Select>
          </Field>
          <Field label="إزاحة أفقية (نقطة، من -80 إلى 80)">
            <Input
              dir="ltr"
              inputMode="numeric"
              type="number"
              min={-80}
              max={80}
              step={1}
              value={text("label_offset_x")}
              onChange={(e) => set("label_offset_x", e.target.value)}
            />
          </Field>
          <Field label="إزاحة رأسية (نقطة، من -80 إلى 80)">
            <Input
              dir="ltr"
              inputMode="numeric"
              type="number"
              min={-80}
              max={80}
              step={1}
              value={text("label_offset_y")}
              onChange={(e) => set("label_offset_y", e.target.value)}
            />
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
  );
}
