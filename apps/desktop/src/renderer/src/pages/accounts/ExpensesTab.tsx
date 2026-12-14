import { useCallback, useEffect, useRef, useState } from "react";
import { Image as ImageIcon, ImagePlus, Trash2 } from "lucide-react";
import { isStaffExpenseCategory } from "@cashier/shared";
import { api, apiImageBlob, apiMultipart } from "../../lib/api";
import { ar } from "../../lib/ar";
import { usePermissions } from "../../lib/usePermissions";
import { useToast } from "../../components/Toast";
import { Button, Card, Input, Modal, Select, Table } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { useFormValidation, type FieldSpec, type FormError } from "../../components/forms/useFormValidation";
import { RecurringExpensesManager } from "./RecurringExpensesManager";
import {
  Badge,
  EmptyRow,
  ErrorBox,
  Money,
  errorText,
  formatDateTime,
  kindLabel,
  moneyText,
  parseEgp,
  type Account,
  type Ledger,
  type LedgerItem,
} from "./shared";

const t = ar.accounts;
const RECENT = 10;

type Category = { id: number; name: string; is_recurring: number; affects_profit: number };
type LowBalanceCode = "SAFE_LOW" | "DRAWER_LOW" | "WALLET_LOW";
type MyExpense = {
  id: number;
  at: string;
  expense_category: string | null;
  amount: number;
  description: string | null;
  actor_name: string | null;
  has_receipt_image: number;
};
type UploadFailure = { id: number; file: File };
type MyExpenses = {
  items: MyExpense[];
  count: number;
  total_amount: number;
  actor_name: string | null;
  page: number;
  pageSize: number;
};
const SPECS: FieldSpec[] = [
  { id: "expense-account", label: t.expenses.account },
  { id: "expense-category", label: t.expenses.category },
  { id: "expense-amount", label: t.amountLabel },
  { id: "expense-description", label: t.expenses.description },
];

function warningTitle(code: string | undefined): string {
  return code && code in t.lowBalance && code !== "generic"
    ? t.lowBalance[code as LowBalanceCode]
    : t.lowBalance.generic;
}

export function ExpensesTab({
  accounts,
  onChanged,
}: {
  accounts: Account[];
  onChanged: () => void;
}) {
  const { isOwner, can } = usePermissions();
  const canCreate = can("action.expense.create");
  // Owner keeps the full expense screen; a staff user gets only their own two categories.
  const cashierOnly = !isOwner && canCreate;
  const { toast } = useToast();
  const [categories, setCategories] = useState<Category[]>([]);
  const [account, setAccount] = useState("shop");
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recent, setRecent] = useState<LedgerItem[]>([]);
  const [recentLoading, setRecentLoading] = useState(true);
  const [recentError, setRecentError] = useState("");
  const [mine, setMine] = useState<MyExpenses | null>(null);
  const [mineLoading, setMineLoading] = useState(true);
  const [mineError, setMineError] = useState("");
  const [tick, setTick] = useState(0);
  const form = useFormValidation();
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [receiptFileName, setReceiptFileName] = useState("");
  const [receiptError, setReceiptError] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);
  const [uploadFailure, setUploadFailure] = useState<UploadFailure | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const [fullReceipt, setFullReceipt] = useState<{ id: number; url: string } | null>(null);
  const objectUrls = useRef<Set<string>>(new Set());
  const loadedThumbs = useRef<Set<number>>(new Set());
  const receiptInput = useRef<HTMLInputElement>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const trackUrl = useCallback((url: string) => {
    objectUrls.current.add(url);
    return url;
  }, []);
  const revokeUrl = useCallback((url: string | null) => {
    if (!url) return;
    URL.revokeObjectURL?.(url);
    objectUrls.current.delete(url);
  }, []);
  useEffect(
    () => () => {
      objectUrls.current.forEach((url) => URL.revokeObjectURL?.(url));
      objectUrls.current.clear();
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );

  const visibleCategories = cashierOnly
    ? categories.filter((row) => isStaffExpenseCategory(row.name))
    : categories;
  const accountChoices = cashierOnly
    ? accounts.filter((a) => a.code === "shop" || a.code === "repair")
    : accounts;
  const choices = accountChoices.length
    ? accountChoices
    : cashierOnly
      ? [{ code: "shop", name: t.cashbox.groups.shop, balance: 0 }]
      : [{ code: "shop", name: "—", balance: 0 }];

  useEffect(() => {
    if (cashierOnly && account !== "shop" && account !== "repair")
      setAccount("shop");
  }, [cashierOnly, account]);

  const loadCategories = useCallback(async () => {
    try {
      const rows = await api<Category[]>("/accounts/expense-categories");
      setCategories(rows);
      const allowed = cashierOnly
        ? rows.filter((row) => isStaffExpenseCategory(row.name))
        : rows;
      setCategoryId((current) => {
        if (current && allowed.some((row) => String(row.id) === current)) return current;
        return allowed[0] ? String(allowed[0].id) : "";
      });
    } catch (e) {
      setError(errorText(e));
    }
  }, [cashierOnly]);
  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  // The amount is the first thing typed, so the cursor starts there.
  useEffect(() => {
    if (!canCreate) return;
    const id = requestAnimationFrame(() => document.getElementById("expense-amount")?.focus());
    return () => cancelAnimationFrame(id);
  }, [canCreate]);

  // Owner: the original general ledger view.
  useEffect(() => {
    if (cashierOnly || !canCreate) return;
    let cancelled = false;
    void (async () => {
      setRecentLoading(true);
      setRecentError("");
      try {
        const get = (kind: string) =>
          api<Ledger>(
            `/accounts/${account}/transactions?page=1&pageSize=${RECENT}&kind=${kind}`,
          );
        const [expenses, salaries] = await Promise.all([
          get("expense"),
          get("salary"),
        ]);
        const merged = [...expenses.items, ...salaries.items]
          .sort((a, b) =>
            a.at === b.at ? b.id - a.id : a.at < b.at ? 1 : -1,
          )
          .slice(0, RECENT);
        if (!cancelled) setRecent(merged);
      } catch (e) {
        if (!cancelled) setRecentError(errorText(e));
      } finally {
        if (!cancelled) setRecentLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [account, cashierOnly, canCreate, tick]);

  // Staff: only their own expenses, filtered to today on the server.
  useEffect(() => {
    if (!cashierOnly) return;
    let cancelled = false;
    void (async () => {
      setMineLoading(true);
      setMineError("");
      try {
        const rows = await api<MyExpenses>(`/accounts/my-expenses?page=1&pageSize=${RECENT}`);
        if (!cancelled) setMine(rows);
      } catch (e) {
        if (!cancelled) setMineError(errorText(e));
      } finally {
        if (!cancelled) setMineLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cashierOnly, tick]);

  function clearReceiptSelection() {
    revokeUrl(receiptPreview);
    setReceiptPreview(null);
    setReceiptFile(null);
    setReceiptFileName("");
    setReceiptError("");
    if (receiptInput.current) receiptInput.current.value = "";
  }

  function chooseReceipt(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      setReceiptError(t.expenses.receiptInvalidType);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setReceiptError(t.expenses.receiptTooLarge);
      return;
    }
    revokeUrl(receiptPreview);
    setReceiptFile(file);
    setReceiptFileName(file.name);
    setReceiptPreview(trackUrl(URL.createObjectURL(file)));
    setReceiptError("");
    setUploadFailure(null);
    setUploadError("");
  }

  function removeReceipt() {
    clearReceiptSelection();
    setUploadFailure(null);
    setUploadError("");
  }

  async function sendReceipt(id: number, file: File): Promise<boolean> {
    setUploading(true);
    try {
      await apiMultipart(`/accounts/expenses/${id}/image`, file);
      return true;
    } catch {
      return false;
    } finally {
      setUploading(false);
    }
  }

  async function retryUpload() {
    if (!uploadFailure || uploading) return;
    const ok = await sendReceipt(uploadFailure.id, uploadFailure.file);
    if (!ok) {
      setUploadError(t.expenses.uploadFailed);
      return;
    }
    setUploadFailure(null);
    setUploadError("");
    clearReceiptSelection();
    setTick((n) => n + 1);
  }

  useEffect(() => {
    if (!cashierOnly || !mine) return;
    for (const row of mine.items) {
      if (!row.has_receipt_image || loadedThumbs.current.has(row.id)) continue;
      loadedThumbs.current.add(row.id);
      void apiImageBlob(`/accounts/expenses/${row.id}/image?variant=thumb`)
        .then((blob) =>
          setThumbs((current) => ({
            ...current,
            [row.id]: trackUrl(URL.createObjectURL(blob)),
          })),
        )
        .catch(() => loadedThumbs.current.delete(row.id));
    }
  }, [cashierOnly, mine, trackUrl]);

  function closeReceipt() {
    if (fullReceipt) revokeUrl(fullReceipt.url);
    setFullReceipt(null);
  }

  async function openReceipt(id: number) {
    closeReceipt();
    try {
      const blob = await apiImageBlob(`/accounts/expenses/${id}/image?variant=full`);
      setFullReceipt({ id, url: trackUrl(URL.createObjectURL(blob)) });
    } catch {
      setMineError("تعذر تحميل الصورة");
    }
  }

  async function submit() {
    if (busy || !canCreate) return;
    const piasters = parseEgp(amount);
    const local: FormError[] = [];
    if (!categoryId)
      local.push({
        fieldId: "expense-category",
        label: t.expenses.category,
        message: t.expenses.categoryRequired,
      });
    if (piasters === null || piasters <= 0)
      local.push({
        fieldId: "expense-amount",
        label: t.amountLabel,
        message: t.invalidAmount,
      });
    if (form.validate(SPECS, null, {}, local).length) {
      form.focusFirst();
      return;
    }
    if (piasters === null || piasters <= 0) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<{
        id: number;
        balance: number;
        warning?: { code?: string; message_ar?: string } | null;
      }>("/accounts/expenses", {
        method: "POST",
        body: {
          account,
          category_id: Number(categoryId),
          amount: piasters,
          description: description.trim() || undefined,
        },
      });
      // Low balance is advisory only; the expense was saved.
      if (res.warning)
        toast({
          kind: "warning",
          title: warningTitle(res.warning.code),
          message: res.warning.message_ar || warningTitle(res.warning.code),
        });
      toast({
        kind: "success",
        title: t.expenses.saved,
        message: `${moneyText(piasters)} — ${choices.find((a) => a.code === account)?.name ?? account} — ${t.balanceNow}: ${moneyText(res.balance)}`,
      });
      let uploaded = true;
      if (receiptFile) {
        uploaded = await sendReceipt(res.id, receiptFile);
        if (uploaded) clearReceiptSelection();
        else {
          setUploadFailure({ id: res.id, file: receiptFile });
          setUploadError(t.expenses.uploadFailed);
        }
      }
      setAmount("");
      setDescription("");
      if (uploaded) {
        setSavedNotice(true);
        if (noticeTimer.current) clearTimeout(noticeTimer.current);
        noticeTimer.current = setTimeout(() => setSavedNotice(false), 3000);
      }
      setTick((n) => n + 1);
      onChanged();
      requestAnimationFrame(() => document.getElementById("expense-amount")?.focus());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!canCreate) {
    return (
      <Card>
        <ErrorBox>{t.expenses.noCreate}</ErrorBox>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <h2 className="text-lg font-bold text-slate-900">{t.expenses.add}</h2>
          <p className="-mt-2 text-xs text-slate-500">
            اضغط Enter للحفظ بعد إدخال المبلغ.
          </p>
          <ErrorSummary form={form} />
          <div className="grid gap-3 md:grid-cols-3">
            <FormField id="expense-amount" label={t.amountLabel} form={form}>
              <Input
                inputMode="decimal"
                placeholder="0.00"
                autoComplete="off"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                className="!h-14 !text-xl font-bold"
              />
            </FormField>
            <FormField id="expense-category" label={t.expenses.category} form={form}>
              <Select
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                {visibleCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="expense-account" label={t.expenses.account} form={form}>
              <Select
                value={account}
                onChange={(event) => setAccount(event.target.value)}
              >
                {choices.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <div className="grid items-start gap-3 md:grid-cols-2">
            <FormField id="expense-description" label={t.expenses.description} form={form}>
              <Input
                maxLength={300}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </FormField>
            <div className="space-y-1">
              <span className="block text-[13px] font-semibold text-slate-600">
                {t.expenses.receiptImage}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={receiptInput}
                  id="expense-receipt"
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={chooseReceipt}
                />
                <Button type="button" variant="ghost" onClick={() => receiptInput.current?.click()}>
                  <ImagePlus className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
                  {t.expenses.receiptAttach}
                </Button>
                {receiptPreview && (
                  <>
                    <img
                      src={receiptPreview}
                      alt={t.expenses.receiptPreview}
                      className="h-11 w-11 rounded-lg border border-slate-200 object-cover"
                    />
                    <span dir="ltr" className="max-w-[180px] truncate text-xs text-slate-600">
                      {receiptFileName}
                    </span>
                    <Button type="button" variant="ghost" className="h-9 px-3" onClick={removeReceipt}>
                      <Trash2 className="ml-1 inline-block h-4 w-4" aria-hidden="true" />
                      {t.expenses.receiptRemove}
                    </Button>
                  </>
                )}
              </div>
              {receiptError && <p className="text-sm text-red-600">{receiptError}</p>}
            </div>
          </div>
          {savedNotice && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
              {t.expenses.saved}
            </div>
          )}
          {uploadError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <span>{uploadError}</span>{" "}
              <Button type="button" variant="ghost" onClick={() => void retryUpload()}>
                {t.expenses.retryUpload}
              </Button>
            </div>
          )}
          {error && <ErrorBox>{error}</ErrorBox>}
          <Button type="submit" disabled={busy || uploading} variant="success">
            {busy ? ar.common.loading : t.expenses.submit}
          </Button>
        </form>
      </Card>

      {!cashierOnly && <RecurringExpensesManager accounts={accounts} onChanged={onChanged} />}

      {cashierOnly ? (
        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-slate-900">{t.expenses.myToday}</h2>
            <span className="font-semibold text-slate-800">
              {t.expenses.myTotal}: <Money value={mine?.total_amount ?? 0} tone="auto" />
            </span>
          </div>
          {mineError && (
            <div className="mb-4">
              <ErrorBox>{mineError}</ErrorBox>
            </div>
          )}
          <div className={mineLoading ? "opacity-60 transition" : "transition"}>
            <Table>
              <thead>
                <tr>
                  {[
                    t.cashbox.cols.at,
                    t.expenses.category,
                    t.cashbox.cols.description,
                    t.expenses.receiptColumn,
                    t.amountLabel,
                  ].map((label) => (
                    <th key={label} className="px-4 py-3">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {mineLoading && mine === null && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      {ar.common.loading}
                    </td>
                  </tr>
                )}
                {mine?.items.length === 0 && !mineLoading && (
                  <EmptyRow cols={5}>{t.expenses.empty}</EmptyRow>
                )}
                {mine?.items.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="whitespace-nowrap px-4 py-3">
                      <span dir="ltr">{formatDateTime(row.at)}</span>
                    </td>
                    <td className="px-4 py-3">
                      <Badge>{row.expense_category ?? kindLabel("expense")}</Badge>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {row.description ?? "—"}
                    </td>
                    <td className="px-4 py-3">
                      {row.has_receipt_image ? (
                        thumbs[row.id] ? (
                          <button
                            type="button"
                            aria-label={t.expenses.receiptOpen}
                            onClick={() => void openReceipt(row.id)}
                          >
                            <img
                              src={thumbs[row.id]}
                              alt={t.expenses.receiptOpen}
                              className="h-10 w-10 rounded border border-slate-200 object-cover"
                            />
                          </button>
                        ) : (
                          <span className="inline-block h-10 w-10 animate-pulse rounded border border-slate-200 bg-slate-100" aria-label={ar.common.loading} />
                        )
                      ) : (
                        <ImageIcon className="h-5 w-5 text-slate-300" aria-label={t.expenses.receiptNoImage} />
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-800">
                      <Money value={row.amount} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          <Modal
            open={fullReceipt !== null}
            title={t.expenses.receiptOpen}
            size="xl"
            mode="view"
            onClose={closeReceipt}
          >
            {fullReceipt && (
              <img
                src={fullReceipt.url}
                alt={t.expenses.receiptOpen}
                className="mx-auto max-h-[75vh] max-w-full rounded-lg bg-white"
              />
            )}
          </Modal>
        </Card>
      ) : (
        <Card>
          <h2 className="mb-4 text-lg font-bold text-slate-900">
            {t.expenses.recent}{" — "}{choices.find((a) => a.code === account)?.name ?? account}
          </h2>
          {recentError && (
            <div className="mb-4">
              <ErrorBox>{recentError}</ErrorBox>
            </div>
          )}
          <div className={recentLoading ? "opacity-60 transition" : "transition"}>
            <Table>
              <thead>
                <tr>
                  {[
                    t.cashbox.cols.at,
                    t.expenses.category,
                    t.cashbox.cols.description,
                    t.amountLabel,
                  ].map((label) => (
                    <th key={label} className="px-4 py-3">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {recent.length === 0 && !recentLoading && (
                  <EmptyRow cols={4}>{t.expenses.empty}</EmptyRow>
                )}
                {recent.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="whitespace-nowrap px-4 py-3">
                      <span dir="ltr">{formatDateTime(row.at)}</span>
                    </td>
                    <td className="px-4 py-3">
                      <Badge>{row.expense_category ?? kindLabel(row.kind)}</Badge>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {row.description ?? "—"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Money value={row.amount} tone="out" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </Card>
      )}
    </div>
  );
}
