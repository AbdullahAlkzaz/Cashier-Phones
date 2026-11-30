import { useState, type ChangeEvent } from "react";
import type { ImportPreview, ImportSeverity } from "@cashier/shared";
import { api, apiDownload, apiUploadFile, ApiRequestError } from "../lib/api";
import { Button, Field, Input, Modal, Money, Select, StatCard, Table } from "../components/ui";

type ImportResult = {
  batch_id: number;
  counts: ImportPreview["counts"];
  opening_value_piasters: number;
};

const STEPS = ["القالب والملف", "الخيارات", "المعاينة", "التأكيد", "النتيجة"];
const ACTION_LABELS = {
  new: "جديدة",
  update: "تحديث",
  skip: "متجاهلة",
  error: "خطأ",
} as const;

type IssueFilter = "all" | ImportSeverity;

function messageOf(error: unknown): string {
  return error instanceof ApiRequestError ? error.messageAr : "تعذر إكمال الاستيراد";
}

export function ProductImportWizard({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: () => Promise<void> | void;
}) {
  // All hooks run before any conditional JSX, including the step branches below.
  const [step, setStep] = useState(1);
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"create_only" | "create_update">("create_only");
  const [createCategories, setCreateCategories] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [filter, setFilter] = useState<IssueFilter>("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmingDuplicate, setConfirmingDuplicate] = useState(false);

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0] ?? null;
    setFile(chosen);
    setPreview(null);
    setResult(null);
    setError(chosen ? "" : "اختر ملفًا أولًا");
  }

  async function startPreview() {
    if (!file) {
      setError("اختر ملف Excel أو CSV أولًا");
      return;
    }
    setBusy(true);
    setError("");
    try {
      setPreview(
        await apiUploadFile<ImportPreview>("/inventory/import/preview", file, {
          mode,
          create_categories: String(createCategories),
        }),
      );
      setStep(3);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    if (!preview) {
      setError("أعد المعاينة قبل التنفيذ");
      return;
    }
    if (preview.counts.errors > 0) {
      setError("المعاينة فيها أخطاء؛ صحّح الملف وأعد المعاينة قبل التنفيذ");
      return;
    }
    if (preview.duplicate_file && !confirmingDuplicate) {
      setConfirmingDuplicate(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      setResult(
        await api<ImportResult>("/inventory/import/execute", {
          method: "POST",
          body: { token: preview.token, file_hash: preview.file_hash },
        }),
      );
      setStep(5);
      await onImported();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function downloadTemplate() {
    try {
      await apiDownload("/inventory/import/template", "قالب المنتجات.xlsx");
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function downloadErrors() {
    if (!preview) return;
    try {
      await apiDownload(
        `/inventory/import/errors?token=${encodeURIComponent(preview.token)}`,
        "أخطاء الاستيراد.xlsx",
      );
    } catch (e) {
      setError(messageOf(e));
    }
  }

  const shownIssues = (preview?.issues ?? []).filter((issue) =>
    filter === "all" ? true : issue.severity === filter,
  );
  const shownRows = (preview?.rows ?? []).filter((row) => {
    if (filter === "all") return true;
    return preview?.issues.some(
      (issue) => issue.row === row.row && issue.severity === filter,
    );
  });

  return (
    <Modal
      open={open}
      size="xl"
      mode="form"
      dirty={Boolean(file) && step < 5}
      title="استيراد المنتجات من Excel"
      subtitle="قالب عربي، معاينة قبل الحفظ، وتنفيذ واحد آمن"
      testId="product-import"
      onClose={onClose}
    >
      <div className="space-y-5">
        <ol className="flex flex-wrap gap-2 text-sm" aria-label="خطوات الاستيراد">
          {STEPS.map((label, index) => (
            <li
              key={label}
              aria-current={step === index + 1 ? "step" : undefined}
              className={`rounded-full px-3 py-1 ${
                step === index + 1
                  ? "bg-brand font-bold text-white"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {index + 1}. {label}
            </li>
          ))}
        </ol>

        {error && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-700">
            {error}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <div className="rounded-xl border border-line bg-slate-50 p-4">
              <p className="font-bold">الخطوة ١: نزّل القالب واملأه</p>
              <p className="mt-1 text-sm text-slate-600">
                القالب يحتوي على ورقة «المنتجات» وورقة «تعليمات» وصف مثال يُتجاهل تلقائيًا.
              </p>
              <Button type="button" variant="ghost" onClick={() => void downloadTemplate()}>
                تنزيل قالب Excel
              </Button>
            </div>
            <Field label="ملف المنتجات (xlsx أو csv)">
              <Input
                type="file"
                accept=".xlsx,.csv"
                aria-label="ملف المنتجات"
                data-testid="import-file"
                onChange={chooseFile}
              />
            </Field>
            <p className="text-sm text-slate-600">
              {file ? `الملف المختار: ${file.name}` : "لم يُختر ملف بعد."}
            </p>
            <div className="flex justify-end">
              <Button type="button" onClick={() => (file ? setStep(2) : setError("اختر ملفًا أولًا"))}>
                التالي: الخيارات
              </Button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div className="rounded-xl border border-line p-4">
              <p className="font-bold">الخطوة ٢: اختر طريقة الإضافة</p>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <Field label="الوضع">
                  <Select
                    value={mode}
                    aria-label="وضع الاستيراد"
                    onChange={(event) =>
                      setMode(event.target.value as "create_only" | "create_update")
                    }
                  >
                    <option value="create_only">إضافة جديدة فقط</option>
                    <option value="create_update">إضافة وتحديث</option>
                  </Select>
                </Field>
                <label className="mt-6 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={createCategories}
                    onChange={(event) => setCreateCategories(event.target.checked)}
                  />
                  إنشاء التصنيفات الناقصة
                </label>
              </div>
              <p className="mt-3 text-xs text-slate-500">
                في وضع التحديث تُطابق الصفوف بالباركود أولًا ثم بالكود، ولا تتغير كمية منتج موجود أبدًا.
              </p>
            </div>
            <div className="flex justify-between">
              <Button type="button" variant="ghost" onClick={() => setStep(1)}>
                رجوع
              </Button>
              <Button type="button" onClick={() => void startPreview()} disabled={busy}>
                {busy ? "جاري المعاينة…" : "معاينة الملف"}
              </Button>
            </div>
          </div>
        )}

        {step === 3 && preview && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard label="جديدة" value={preview.counts.new} />
              <StatCard label="تحديث" value={preview.counts.updated} />
              <StatCard label="متجاهلة" value={preview.counts.skipped} />
              <StatCard label="أخطاء" value={preview.counts.errors} tone="payable" />
              <StatCard label="تحذيرات" value={preview.counts.warnings} />
            </div>
            <StatCard
              label="قيمة رصيد الافتتاحي"
              value={<Money value={preview.opening_value_piasters} tone="inherit" />}
              note="تُسجَّل كمخزون فقط بلا حركة نقدية"
            />
            {preview.duplicate_file && (
              <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-800">
                تحذير: هذا الملف مستورد من قبل. يمكنك المتابعة، لكن راجع الأرقام قبل التأكيد.
              </div>
            )}
            <div className="flex flex-wrap gap-2" role="group" aria-label="فلتر المعاينة">
              {(
                [
                  ["all", "الكل"],
                  ["error", "أخطاء فقط"],
                  ["warning", "تحذيرات فقط"],
                ] as const
              ).map(([key, label]) => (
                <Button
                  key={key}
                  type="button"
                  variant={filter === key ? "primary" : "ghost"}
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                >
                  {label}
                </Button>
              ))}
              <Button type="button" variant="ghost" onClick={() => void downloadErrors()}>
                تنزيل ملف الأخطاء
              </Button>
            </div>
            <div className="max-h-72 overflow-auto">
              <Table>
                <thead>
                  <tr>
                    <th>السطر</th>
                    <th>المنتج</th>
                    <th>التصنيف</th>
                    <th>الإجراء</th>
                    <th>الحقل</th>
                    <th>السبب</th>
                  </tr>
                </thead>
                <tbody>
                  {shownRows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        لا توجد صفوف مطابقة للفلتر.
                      </td>
                    </tr>
                  )}
                  {shownRows.map((row) => {
                    const rowIssues = shownIssues.filter((issue) => issue.row === row.row);
                    return (
                      <tr key={row.row}>
                        <td>{row.row}</td>
                        <td>{row.name}</td>
                        <td>{row.category}</td>
                        <td>{ACTION_LABELS[row.action]}</td>
                        <td>{rowIssues.map((issue) => issue.field).join("، ") || "—"}</td>
                        <td>
                          {rowIssues.map((issue) => issue.message_ar).join("؛ ") || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
            {preview.counts.errors > 0 && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-700">
                لا يمكن التنفيذ قبل إصلاح الأخطاء. نزّل ملف الأخطاء ثم أعد رفع الملف.
              </div>
            )}
            <div className="flex justify-between">
              <Button type="button" variant="ghost" onClick={() => setStep(2)}>
                رجوع
              </Button>
              <Button type="button" onClick={() => setStep(4)}>
                متابعة إلى التأكيد
              </Button>
            </div>
          </div>
        )}

        {step === 4 && preview && (
          <div className="space-y-4" role="alertdialog" aria-label="تأكيد تنفيذ الاستيراد">
            <div className="rounded-xl border border-line p-5">
              <p className="text-lg font-bold">تأكيد تنفيذ الاستيراد</p>
              <p className="mt-2 text-sm text-slate-600">
                سيُنفَّذ كل شيء في خطوة واحدة: {preview.counts.new} منتجًا جديدًا، و
                {preview.counts.updated} تحديثًا، بقيمة افتتاحية{" "}
                <Money value={preview.opening_value_piasters} />. لا يمكن التراجع إلا بإلغاء الدفعة
                قبل أي بيع أو حركة لاحقة.
              </p>
              {preview.duplicate_file && confirmingDuplicate && (
                <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  أنت تؤكد المتابعة رغم أن هذا الملف مستورد من قبل.
                </p>
              )}
            </div>
            <div className="flex justify-between">
              <Button type="button" variant="ghost" onClick={() => setStep(3)}>
                رجوع
              </Button>
              <Button type="button" variant="success" onClick={() => void runImport()} disabled={busy}>
                {busy ? "جاري التنفيذ…" : "تأكيد التنفيذ"}
              </Button>
            </div>
          </div>
        )}

        {step === 5 && result && (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
              <p className="text-lg font-bold text-emerald-800">تم الاستيراد بنجاح</p>
              <p className="mt-2">رقم الدفعة: {result.batch_id}</p>
              <p>المنتجات الجديدة: {result.counts.new} — التحديثات: {result.counts.updated}</p>
              <p>
                قيمة الرصيد الافتتاحي: <Money value={result.opening_value_piasters} />
              </p>
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                onClick={() => {
                  setStep(1);
                  setFile(null);
                  setPreview(null);
                  setResult(null);
                  setConfirmingDuplicate(false);
                  onClose();
                }}
              >
                إغلاق
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
