import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import {
  getSoundSettings,
  playNotificationSound,
  type SoundKind,
  type SoundSettings,
  saveSoundSettings,
} from "../lib/notificationSound";

type ToastInput = {
  kind: SoundKind;
  title: string;
  message: string;
  duration?: number;
  persistent?: boolean;
};
type Toast = ToastInput & { id: number; duration: number };
type ToastContext = {
  toast: (input: ToastInput) => void;
  sound: SoundSettings;
  setSound: (value: SoundSettings) => void;
  testSound: (kind: SoundKind) => void;
};
const Context = createContext<ToastContext | null>(null);
const durations: Record<SoundKind, number> = {
  success: 3000,
  warning: 5000,
  error: 6000,
  info: 4000,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const itemsRef = useRef<Toast[]>([]);
  const nextIdRef = useRef(1);
  const [sound, setSoundState] = useState(getSoundSettings);
  function commit(next: Toast[]) {
    itemsRef.current = next;
    setItems(next);
  }
  function remove(id: number) {
    commit(itemsRef.current.filter((item) => item.id !== id));
  }
  function toast(input: ToastInput) {
    const duplicate = itemsRef.current.some(
      (item) =>
        item.kind === input.kind &&
        item.title === input.title &&
        item.message === input.message,
    );
    if (duplicate) return;
    const item: Toast = {
      ...input,
      id: nextIdRef.current++,
      duration: input.duration ?? durations[input.kind],
    };
    commit([...itemsRef.current, item]);
    if (!input.persistent)
      window.setTimeout(() => remove(item.id), item.duration);
    playNotificationSound(input.kind, sound);
  }
  function setSound(value: SoundSettings) {
    setSoundState(value);
    saveSoundSettings(value);
  }
  const value = useMemo(
    () => ({
      toast,
      sound,
      setSound,
      testSound: (kind: SoundKind) => playNotificationSound(kind, sound),
    }),
    [sound],
  );
  return (
    <Context.Provider value={value}>
      {children}
      <ToastList
        items={items}
        close={remove}
      />
    </Context.Provider>
  );
}
export function useToast() {
  const value = useContext(Context);
  if (!value) throw new Error("useToast must be used inside ToastProvider");
  return value;
}

function ToastList({
  items,
  close,
}: {
  items: Toast[];
  close: (id: number) => void;
}) {
  return (
    <div
      className="fixed inset-x-0 top-4 z-[80] mx-auto flex w-[min(28rem,calc(100%-2rem))] flex-col gap-3"
      dir="rtl"
      aria-live="polite"
    >
      {items.map((item) => (
        <ToastItem key={item.id} item={item} close={close} />
      ))}
    </div>
  );
}
function ToastItem({
  item,
  close,
}: {
  item: Toast;
  close: (id: number) => void;
}) {
  const Icon =
    item.kind === "success"
      ? CheckCircle2
      : item.kind === "error"
        ? XCircle
        : item.kind === "warning"
          ? AlertTriangle
          : Info;
  const colors =
    item.kind === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
      : item.kind === "error"
        ? "border-red-200 bg-red-50 text-red-900"
        : item.kind === "warning"
          ? "border-amber-200 bg-amber-50 text-amber-900"
          : "border-blue-200 bg-blue-50 text-blue-900";
  return (
    <div
      className={`relative overflow-hidden rounded-xl border p-4 shadow-lg ${colors}`}
      role="status"
    >
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-bold">{item.title}</p>
          <p className="mt-1 text-sm">{item.message}</p>
        </div>
        <button
          type="button"
          onClick={() => close(item.id)}
          aria-label="إغلاق"
          className="rounded-lg p-1 hover:bg-black/5"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {!item.persistent && (
        <div className="absolute inset-x-0 bottom-0 h-1 bg-current/15">
          <div
            className="h-full origin-right animate-[toast-progress_linear_forwards] bg-current"
            style={{ animationDuration: `${item.duration}ms` }}
          />
        </div>
      )}
    </div>
  );
}
