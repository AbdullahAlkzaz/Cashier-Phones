import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { Input } from "./ui";

function toLatinDigits(v: string): string {
  return v.replace(/[٠-٩]/g, (d) => String("0123456789".charAt("٠١٢٣٤٥٦٧٨٩".indexOf(d))));
}

export type DeviceCatalogSuggestion = {
  model_id: number;
  brand: string;
  model: string;
  device_type: string;
  release_year: number | null;
  label: string;
};

type Props = {
  value: string;
  onChangeText: (text: string) => void;
  onPick: (item: DeviceCatalogSuggestion) => void;
  error?: string;
  label: string;
  placeholder?: string;
  /** When value equals this (after trim/normalize), suppress search/reopen. */
  selectedLabel?: string | null;
  id?: string;
};

function norm(v: string): string {
  return toLatinDigits(v).trim();
}

export function DeviceModelPicker({
  value,
  onChangeText,
  onPick,
  error,
  label,
  placeholder,
  selectedLabel = null,
  id,
}: Props) {
  const [suggestions, setSuggestions] = useState<DeviceCatalogSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const reqRef = useRef(0);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onMouseDown(event: MouseEvent) {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, []);

  useEffect(() => {
    const q = norm(value);
    if (selectedLabel && norm(value) === norm(selectedLabel)) {
      setSuggestions([]);
      setLoading(false);
      return;
    }
    if (q.length < 2) {
      setSuggestions([]);
      setLoading(false);
      return;
    }
    const reqId = ++reqRef.current;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void api<{ items: DeviceCatalogSuggestion[] }>(
        `/device-catalog/search?q=${encodeURIComponent(q)}&limit=8`,
      )
        .then((res) => {
          if (reqId !== reqRef.current) return;
          setSuggestions(Array.isArray(res?.items) ? res.items.slice(0, 8) : []);
          setActiveIndex(0);
        })
        .catch(() => {
          if (reqId !== reqRef.current) return;
          // كتالوج غير متاح: لا نمنع الكتابة اليدوية.
          setSuggestions([]);
        })
        .finally(() => {
          if (reqId === reqRef.current) setLoading(false);
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [value, selectedLabel]);

  function handleChange(raw: string) {
    const next = toLatinDigits(raw);
    onChangeText(next);
    const selected = selectedLabel;
    if (selected && norm(next) === norm(selected)) {
      setOpen(false);
      setSuggestions([]);
      return;
    }
    setOpen(true);
    setActiveIndex(0);
  }

  function pick(item: DeviceCatalogSuggestion) {
    setSuggestions([]);
    setOpen(false);
    onPick(item);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!open && event.key === "ArrowDown" && suggestions.length > 0) {
      setOpen(true);
      return;
    }
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((i) => Math.min(suggestions.length - 1, i + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (event.key === "Enter") {
      const item = suggestions[activeIndex];
      if (item && suggestions.length > 0) {
        event.preventDefault();
        pick(item);
      }
    }
  }

  const listId = `${id ?? "device-model"}-suggestions`;
  const errId = `${id ?? "device-model"}-err`;
  const showBox = open && norm(value).length >= 2 && !(selectedLabel && norm(value) === norm(selectedLabel));

  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[13px] font-semibold text-slate-600">
        {label}
      </label>
      <div ref={boxRef} className="relative">
        <Input
          id={id}
          maxLength={120}
          dir="ltr"
          autoComplete="off"
          role="combobox"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId : undefined}
          aria-expanded={showBox}
          aria-controls={listId}
          aria-autocomplete="list"
          value={value}
          onChange={(e) => handleChange(e.target.value)}
          onFocus={() => {
            if (norm(value).length >= 2 && !(selectedLabel && norm(value) === norm(selectedLabel))) setOpen(true);
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
        />
        {showBox && (
          <div
            id={listId}
            role="listbox"
            className="absolute z-30 mt-1 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg"
          >
            {loading && suggestions.length === 0 ? (
              <div className="px-3 py-2 text-sm text-slate-500">جارٍ البحث…</div>
            ) : suggestions.length > 0 ? (
              <ul className="max-h-56 overflow-y-auto py-1">
                {suggestions.map((item, index) => (
                  <li
                    key={item.model_id}
                    role="option"
                    aria-selected={index === activeIndex}
                    className={`cursor-pointer px-3 py-2 text-left text-sm ${
                      index === activeIndex ? "bg-brand/10 text-brand" : "text-slate-800 hover:bg-slate-50"
                    }`}
                    dir="ltr"
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                    }}
                    onClick={() => pick(item)}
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
      {error ? (
        <div id={errId} role="alert" className="text-sm text-red-600">
          {error}
        </div>
      ) : null}
    </div>
  );
}
