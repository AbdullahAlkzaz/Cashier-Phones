import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { History, Lock, Smartphone, User, Wallet, Wrench } from "lucide-react";
import { egpToPiasters, lockPatternError, lockPatternPoints, type LockType } from "@cashier/shared";
import { api } from "../../lib/api";
import { Button, Card, Input } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { LockCodeField } from "../../components/lock/LockCodeField";
import { LockPatternGrid, lockDigitsToPattern, lockSequenceText } from "../../components/lock/LockPatternGrid";
import { WhatsAppAction } from "../../components/PhoneNumber";
import {
  useFormValidation,
  type FormError,
} from "../../components/forms/useFormValidation";
import { StatusBadge, Chip, Section } from "./components";
import { nextRequestId, type RequestIdState } from "./requestId";
import {
  TICKET_SPECS,
  accessoryTokens,
  applyServerErrors,
  areaClass,
  egpText,
  toLatinDigits,
  toggleAccessory,
  uid,
  type Detail,
  type Paged,
  type Row,
} from "./shared";

export type FormValues = {
  customer_name: string;
  customer_phone: string;
  device_model: string;
  catalog_model_id: number | null;
  fault: string;
  accessories: string;
  lock_type: LockType;
  lock_code: string;
  notes: string;
  estimated: number | null;
  final: number | null;
};

const ACCESSORIES = ["شريحة", "كفر", "شاحن", "بطارية"] as const;
const COMMON_FAULTS = ["شاشة", "بطارية", "سوكت شحن", "سماعة", "ميكروفون", "تعليق/سوفت"] as const;

const chipsOf = (text: string) =>
  text
    .split(/[،,]/)
    .map((part) => part.trim())
    .filter(Boolean);

/** Edit submits the same values, but without touching the agreed prices. */
export type TicketFormVariant = "intake" | "edit";

/**
 * Intake/edit form: customer, device + accessories, fault, lock, then estimate/notes.
 * One card with light sections; save is pinned to the bottom. Intake shows the estimate
 * and the previous-tickets history; edit is a data-only modal (no prices, no history).
 */
export function TicketForm({
  initial,
  variant = "intake",
  withEstimate,
  withFinal,
  busy,
  submitLabel,
  onSubmit,
  onCreated,
  onCancel,
  onDirtyChange,
}: {
  initial?: Detail;
  variant?: TicketFormVariant;
  withEstimate?: boolean;
  withFinal?: boolean;
  busy: boolean;
  submitLabel: string;
  onSubmit?: (values: FormValues) => void;
  onCreated?: (created: Detail) => void;
  onCancel: () => void;
  /** Called with true while the form holds data that is not saved yet. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const form = useFormValidation();
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const isIntake = variant === "intake";
  const [f, setF] = useState({
    customer_name: initial?.customer_name ?? "",
    customer_phone: initial?.customer_phone ?? "",
    device_model: initial?.device_model ?? "",
    fault: initial?.fault ?? "",
    accessories: initial?.accessories ?? "",
    lock_type: initial?.lock_type ?? (initial?.lock_code ? "text" : "none"),
    lock_code: initial?.lock_code ?? "",
    notes: initial?.notes ?? "",
    estimated: egpText(initial?.estimated_price),
    final: egpText(initial?.final_price),
  });
  const requestRef = useRef<RequestIdState>(null);
  const baseline = useRef(JSON.stringify(f));
  const dirty = JSON.stringify(f) !== baseline.current;
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const [previous, setPrevious] = useState<Row[] | null>(null);
  const [previousLoading, setPreviousLoading] = useState(false);
  const [previousError, setPreviousError] = useState("");
  const [catalogModelId, setCatalogModelId] = useState<number | null>(null);
  const catalogModelIdRef = useRef<number | null>(null);
  const selectedModelLabelRef = useRef<string | null>(null);
  const justPickedAtRef = useRef(0);
  const [modelSuggestions, setModelSuggestions] = useState<Array<{ model_id: number; label: string }>>([]);
  const [modelSuggestOpen, setModelSuggestOpen] = useState(false);
  const [modelSuggestLoading, setModelSuggestLoading] = useState(false);
  const [modelActiveIndex, setModelActiveIndex] = useState(0);
  const modelSuggestReq = useRef(0);
  const modelBoxRef = useRef<HTMLDivElement>(null);
  const skipNextModelSearch = useRef(false);

  const set =
    (key: keyof typeof f) =>
    (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setF({ ...f, [key]: toLatinDigits(e.target.value) });

  // AGENTS.md: typing the phone shows that number's earlier tickets and fills the name
  // from the latest one when the name is still empty. A new ticket only.
  useEffect(() => {
    const phone = f.customer_phone.trim();
    if (initial || !isIntake || phone.length < 7) {
      setPrevious(null);
      setPreviousLoading(false);
      setPreviousError("");
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setPreviousLoading(true);
      setPreviousError("");
      const q = new URLSearchParams({ page: "1", page_size: "5", search: phone, status: "all" });
      api<Paged<Row>>(`/repairs?${q}`)
        .then((result) => {
          if (cancelled) return;
          const items = Array.isArray(result?.items) ? result.items : [];
          setPrevious(items);
          const latest = items[0];
          if (!latest) return;
          setF((prev) =>
            prev.customer_name.trim()
              ? prev
              : { ...prev, customer_name: latest.customer_name },
          );
        })
        .catch(() => {
          if (!cancelled) {
            setPrevious([]);
            setPreviousError("تعذر تحميل التذاكر السابقة");
          }
        })
        .finally(() => {
          if (!cancelled) setPreviousLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [f.customer_phone, initial, isIntake]);

  useEffect(() => {
    if (!modelSuggestOpen) return;
    function onMouseDown(event: MouseEvent) {
      if (!modelBoxRef.current?.contains(event.target as Node)) setModelSuggestOpen(false);
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [modelSuggestOpen]);

  useEffect(() => {
    const q = f.device_model.trim();
    if (skipNextModelSearch.current) {
      // keep skip flag until real user edit; just clear suggestions
      setModelSuggestions([]);
      setModelSuggestLoading(false);
      return;
    }
    if (q.length < 2) {
      setModelSuggestions([]);
      setModelSuggestLoading(false);
      return;
    }
    const id = ++modelSuggestReq.current;
    setModelSuggestLoading(true);
    setModelSuggestions([]);
    const timer = window.setTimeout(() => {
      void api<{ items: Array<{ model_id: number; label: string }> }>(
        `/device-catalog/search?q=${encodeURIComponent(q)}&limit=8`,
      )
        .then((res) => {
          if (id !== modelSuggestReq.current) return;
          setModelSuggestions(Array.isArray(res?.items) ? res.items.slice(0, 8) : []);
          setModelActiveIndex(0);
        })
        .catch(() => {
          if (id !== modelSuggestReq.current) return;
          // كتالوج غير متاح: لا نمنع الكتابة اليدوية.
          setModelSuggestions([]);
        })
        .finally(() => {
          if (id === modelSuggestReq.current) setModelSuggestLoading(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [f.device_model]);

  function toggleFault(token: string) {
    setF((prev) => {
      const tokens = chipsOf(prev.fault);
      const next = tokens.includes(token) ? tokens.filter((part) => part !== token) : [...tokens, token];
      return { ...prev, fault: next.join("، ") };
    });
    form.clear("fault");
  }

  function cancel() {
    if (dirty && !window.confirm("لديك بيانات غير محفوظة. هل تريد الإلغاء؟")) return;
    onCancel();
  }

  function lockOnPoint(dot: number) {
    const tokens = lockPatternPoints(f.lock_code);
    if (tokens.includes(dot) || tokens.length >= 9) return;
    const next = [...tokens, dot];
    setF((prev) => ({ ...prev, lock_type: "pattern", lock_code: next.join("-") }));
  }

  function onDeviceModelChange(value: string) {
    const next = toLatinDigits(value);
    if (skipNextModelSearch.current) {
      // ignore spurious controlled-input change events right after selection
      if (Date.now() - justPickedAtRef.current < 400 || next === selectedModelLabelRef.current) {
        setF((prev) => ({ ...prev, device_model: next }));
        return;
      }
      // user continued typing after a selection
      skipNextModelSearch.current = false;
    }
    if (next !== selectedModelLabelRef.current) {
      catalogModelIdRef.current = null;
      selectedModelLabelRef.current = null;
      setCatalogModelId(null);
    }
    setF((prev) => ({ ...prev, device_model: next }));
    setModelSuggestOpen(true);
    setModelActiveIndex(0);
  }

  function pickModelSuggestion(item: { model_id: number; label: string }) {
    skipNextModelSearch.current = true;
    justPickedAtRef.current = Date.now();
    catalogModelIdRef.current = item.model_id;
    selectedModelLabelRef.current = item.label;
    setCatalogModelId(item.model_id);
    setF((prev) => ({ ...prev, device_model: item.label }));
    setModelSuggestions([]);
    setModelSuggestOpen(false);
    form.clear("device_model");
  }

  function onDeviceModelKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!modelSuggestOpen && event.key === "ArrowDown" && modelSuggestions.length > 0) {
      setModelSuggestOpen(true);
      return;
    }
    if (!modelSuggestOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setModelSuggestOpen(false);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setModelActiveIndex((i) => Math.min(modelSuggestions.length - 1, i + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setModelActiveIndex((i) => Math.max(0, i - 1));
    } else if (event.key === "Enter") {
      const item = modelSuggestions[modelActiveIndex];
      if (item && modelSuggestions.length > 0) {
        event.preventDefault();
        pickModelSuggestion(item);
      }
    }
  }

  function submit() {
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      const name = f.customer_name.trim();
      const phone = f.customer_phone.trim();
      const model = f.device_model.trim();
      const fault = f.fault.trim();
      const local: FormError[] = [];
      if (!name) local.push({ fieldId: "customer_name", label: "اسم العميل", message: "مطلوب" });
      if (!phone) local.push({ fieldId: "customer_phone", label: "رقم التليفون", message: "مطلوب" });
      if (!model) local.push({ fieldId: "device_model", label: "موديل الجهاز", message: "مطلوب" });
      if (!fault) local.push({ fieldId: "fault", label: "العطل", message: "مطلوب" });
      const estimated = f.estimated.trim() ? egpToPiasters(f.estimated) : null;
      if (withEstimate !== false && f.estimated.trim() && estimated === null) {
        local.push({ fieldId: "estimated_price", label: "السعر التقديري (ج)", message: "السعر غير صحيح" });
      }
      const final = f.final.trim() ? egpToPiasters(f.final) : null;
      if (withFinal && f.final.trim() && (final === null || final <= 0)) {
        local.push({ fieldId: "final_price", label: "السعر النهائي (ج)", message: "السعر النهائي غير صحيح" });
      }
      // The lock travels as one value: «بدون» has no code, a gesture is 4–9 distinct dots.
      if (f.lock_type === "pattern") {
        const lockError = lockPatternError(f.lock_code.trim());
        if (lockError) local.push({ fieldId: "lock_code", label: "كود القفل", message: lockError });
      } else if (f.lock_type === "text" && f.lock_code.trim().length > 32) {
        local.push({ fieldId: "lock_code", label: "كود القفل", message: "كود القفل أطول من 32 حرف" });
      }
      const errs = form.validate(TICKET_SPECS, null, {}, local);
      if (errs.length) {
        form.focusFirst();
        return;
      }
      const values: FormValues = {
        customer_name: name,
        customer_phone: phone,
        device_model: model,
        catalog_model_id: catalogModelIdRef.current,
        fault,
        accessories: f.accessories.trim(),
        lock_type: f.lock_type,
        lock_code: f.lock_type === "none" ? "" : f.lock_code.trim(),
        notes: f.notes.trim(),
        estimated: withEstimate === false ? null : estimated,
        final: withFinal ? final : null,
      };
      if (onCreated) void createTicket(values);
      else onSubmit?.(values);
    } finally {
      savingRef.current = false;
    }
  }

  async function createTicket(values: FormValues) {
    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        customer_name: values.customer_name,
        customer_phone: values.customer_phone,
        device_model: values.device_model,
        fault: values.fault,
      };
      if (values.accessories) body.accessories = values.accessories;
      body.lock_type = values.lock_type;
      if (values.lock_code) body.lock_code = values.lock_code;
      if (values.notes) body.notes = values.notes;
      if (isIntake && withEstimate !== false && values.estimated !== null)
        body.estimated_price = values.estimated;
      const request = nextRequestId(requestRef.current, JSON.stringify(body), uid);
      requestRef.current = request;
      body.request_id = request.id;
      const created = await api<Detail>("/repairs", { method: "POST", body });
      onCreated?.(created);
    } catch (e) {
      applyServerErrors(form, TICKET_SPECS, e);
    } finally {
      setSaving(false);
    }
  }

  const selectedAccessories = accessoryTokens(f.accessories);
  const faultChips = chipsOf(f.fault);
  const lockValue = { lockType: f.lock_type, code: f.lock_type === "none" ? "" : f.lock_code };

  return (
    <div
      role="presentation"
      className="w-full space-y-4"
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !busy && !saving) {
          event.preventDefault();
          submit();
        }
      }}
    >
      <ErrorSummary form={form} />

      <Card>
        <div className="divide-y divide-slate-200">
          <Section title="العميل" icon={User} hint="اكتب التليفون الأول — لو العميل جه قبل كده هتظهر تذاكره والاسم يتملى لوحده.">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <FormField id="customer_phone" label="رقم التليفون" form={form} action={<WhatsAppAction value={f.customer_phone} />}>
                <Input
                  maxLength={30}
                  inputMode="tel"
                  dir="ltr"
                  autoComplete="off"
                  autoFocus={isIntake}
                  value={f.customer_phone}
                  onChange={(e) =>
                    setF({ ...f, customer_phone: toLatinDigits(e.target.value).replace(/[\s-]/g, "") })
                  }
                />
              </FormField>
              <FormField id="customer_name" label="اسم العميل" form={form}>
                <Input maxLength={120} autoComplete="off" value={f.customer_name} onChange={set("customer_name")} />
              </FormField>
            </div>
            {isIntake && f.customer_phone.trim().length >= 7 && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3" aria-live="polite">
                <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
                  <History className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  تذاكر سابقة لنفس الرقم
                </div>
                {previousLoading ? (
                  <div className="text-sm text-slate-500">جاري البحث…</div>
                ) : previousError ? (
                  <div className="text-sm text-red-700">{previousError}</div>
                ) : !previous?.length ? (
                  <div className="text-sm text-slate-500">مفيش تذاكر قديمة بالرقم ده.</div>
                ) : (
                  <ul className="space-y-1.5">
                    {previous.map((ticket) => (
                      <li
                        key={ticket.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-sm"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-brand ltr-num">#{ticket.number}</span>
                          <span className="font-semibold text-slate-800">{ticket.device_model}</span>
                          <span className="max-w-[260px] truncate text-slate-500">{ticket.fault}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-slate-400 ltr-num">
                            {ticket.received_at.slice(0, 10)}
                          </span>
                          <StatusBadge status={ticket.status} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Section>

          <Section title="الجهاز" icon={Smartphone} hint="اختار الملحقات اللي استلمتها مع الجهاز.">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="device_model" className="block text-[13px] font-semibold text-slate-600">
                  موديل الجهاز
                </label>
                <div ref={modelBoxRef} className="relative">
                  <Input
                    id="device_model"
                    maxLength={120}
                    dir="ltr"
                    autoComplete="off"
                    role="combobox"
                    aria-invalid={form.of("device_model")[0] ? true : undefined}
                    aria-describedby={form.of("device_model")[0] ? "device_model-err" : undefined}
                    aria-expanded={modelSuggestOpen && f.device_model.trim().length >= 2}
                    aria-controls="device-model-suggestions"
                    aria-autocomplete="list"
                    value={f.device_model}
                    onChange={(e) => {
                      onDeviceModelChange(e.target.value);
                      if (form.of("device_model")[0]) form.clear("device_model");
                    }}
                    onFocus={() => {
                      if (f.device_model.trim().length >= 2) setModelSuggestOpen(true);
                    }}
                    onKeyDown={onDeviceModelKeyDown}
                    placeholder="iPhone 13 Pro / ايفون 13"
                  />
                  {modelSuggestOpen && f.device_model.trim().length >= 2 && (
                    <div
                      id="device-model-suggestions"
                      role="listbox"
                      className="absolute z-30 mt-1 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg"
                    >
                      {modelSuggestLoading && modelSuggestions.length === 0 ? (
                        <div className="px-3 py-2 text-sm text-slate-500">جارٍ البحث…</div>
                      ) : modelSuggestions.length > 0 ? (
                        <ul className="max-h-56 overflow-y-auto py-1">
                          {modelSuggestions.map((item, index) => (
                            <li
                              key={item.model_id}
                              role="option"
                              aria-selected={index === modelActiveIndex}
                              className={`cursor-pointer px-3 py-2 text-left text-sm ${
                                index === modelActiveIndex ? "bg-brand/10 text-brand" : "text-slate-800 hover:bg-slate-50"
                              }`}
                              dir="ltr"
                              onMouseEnter={() => setModelActiveIndex(index)}
                              onMouseDown={(e) => {
                                e.preventDefault();
                              }}
                              onClick={() => pickModelSuggestion(item)}
                            >
                              {item.label}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="px-3 py-2 text-sm text-slate-500">لا نتائج، اكتب الاسم يدويًا</div>
                      )}
                    </div>
                  )}
                </div>
                {form.of("device_model")[0] && (
                  <div id="device_model-err" role="alert" className="text-sm text-red-600">
                    {form.of("device_model")[0]!.message}
                  </div>
                )}
              </div>
              <div>
                <div className="mb-2 text-[13px] font-semibold text-slate-600">الملحقات المستلمة</div>
                <div className="flex flex-wrap gap-2" role="group" aria-label="الملحقات المستلمة">
                  {ACCESSORIES.map((item) => (
                    <Chip
                      key={item}
                      active={selectedAccessories.includes(item)}
                      onClick={() =>
                        setF((prev) => ({ ...prev, accessories: toggleAccessory(prev.accessories, item) }))
                      }
                    >
                      {item}
                    </Chip>
                  ))}
                  <Chip active={!selectedAccessories.length} onClick={() => setF((prev) => ({ ...prev, accessories: "" }))}>
                    بدون
                  </Chip>
                </div>
                <div className="mt-3">
                  <FormField id="accessories" label="تفاصيل إضافية (اختياري)" form={form}>
                    <Input maxLength={300} value={f.accessories} onChange={set("accessories")} />
                  </FormField>
                </div>
              </div>
            </div>
          </Section>

          <Section title="العطل" icon={Wrench} hint="اكتب وصف واضح، أو اضغط على عطل شائع يضاف للنص.">
            <FormField id="fault" label="العطل" form={form}>
              <textarea
                className={`${areaClass} min-h-[120px] border-2 text-base font-semibold`}
                maxLength={500}
                value={f.fault}
                onChange={set("fault")}
              />
            </FormField>
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="أعطال شائعة">
              {COMMON_FAULTS.map((fault) => (
                <Chip key={fault} active={faultChips.includes(fault)} onClick={() => toggleFault(fault)}>
                  {fault}
                </Chip>
              ))}
            </div>
          </Section>

          <Section title="قفل الجهاز" icon={Lock} hint="بدون قفل، PIN/كلمة سر، أو نقش — زي ما العميل سلّمه.">
            <div className={`grid grid-cols-1 gap-4 ${f.lock_type === "pattern" ? "lg:grid-cols-2" : ""}`}>
              {/* يمين: نوع القفل + حقل الرمز */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <LockCodeField
                  value={lockValue}
                  onChange={(next) => {
                    setF((prev) => ({ ...prev, lock_type: next.lockType, lock_code: next.code }));
                    form.clear("lock_code");
                  }}
                  error={form.of("lock_code")[0]?.message}
                  hidePattern
                />
              </div>
              {/* يسار: شبكة النقش — بتظهر مع النقش بس، من غير صندوق فاضي */}
              {f.lock_type === "pattern" && (
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <LockPatternGrid
                    points={lockPatternPoints(f.lock_code)}
                    onPoint={lockOnPoint}
                    interactive
                    showAllNumbers
                    label="ارسم نقش القفل"
                    className="h-32 w-32"
                  />
                  <div className="mt-3 text-sm">
                    التسلسل: <strong className="ltr-num">{lockSequenceText(lockPatternPoints(f.lock_code))}</strong>
                  </div>
                  <label className="mt-3 block text-xs font-semibold text-slate-600">
                    أو اكتب الأرقام
                    <Input
                      aria-label="أرقام النقش"
                      inputMode="numeric"
                      maxLength={9}
                      className="mt-1 h-10 w-28"
                      value={f.lock_code.replace(/-/g, "")}
                      onChange={(e) => setF((prev) => ({ ...prev, lock_code: lockDigitsToPattern(toLatinDigits(e.target.value)) }))}
                    />
                  </label>
                  <Button
                    variant="ghost"
                    className="mt-3 h-10 px-3"
                    onClick={() => setF((prev) => ({ ...prev, lock_type: "pattern", lock_code: "" }))}
                  >
                    مسح
                  </Button>
                </div>
              )}
            </div>
          </Section>

          <Section title="السعر والملاحظات" icon={Wallet}>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {withEstimate !== false && (
                <FormField id="estimated_price" label="السعر التقديري (ج)" form={form}>
                  <Input inputMode="decimal" value={f.estimated} onChange={set("estimated")} />
                </FormField>
              )}
              {withFinal && (
                <FormField id="final_price" label="السعر النهائي (ج)" form={form}>
                  <Input inputMode="decimal" value={f.final} onChange={set("final")} />
                </FormField>
              )}
              <div className={withEstimate === false || withFinal === false ? "md:col-span-2" : undefined}>
                <FormField id="notes" label="ملاحظات (اختياري)" form={form}>
                  <textarea className={areaClass} maxLength={500} value={f.notes} onChange={set("notes")} />
                </FormField>
              </div>
            </div>
          </Section>
        </div>
      </Card>

      <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border-t border-slate-200 bg-white/95 px-1 py-3 backdrop-blur">
        <Button variant="success" disabled={busy || saving} onClick={submit}>
          {busy || saving ? "جاري الحفظ…" : submitLabel}
        </Button>
        <Button variant="ghost" onClick={cancel}>
          إلغاء
        </Button>
        {onCreated && (
          <span className="text-xs text-slate-500">Ctrl + Enter للحفظ — بعد الحفظ تظهر نافذة العربون على طول.</span>
        )}
      </div>
    </div>
  );
}
