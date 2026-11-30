import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  api,
  ApiRequestError,
  clearOwnerToken,
  hasOwnerToken,
  onOwnerTokenChange,
  setOwnerToken,
} from "./api";
import { Button, Modal } from "../components/ui";

type OwnerContextValue = {
  active: boolean;
  request: () => Promise<boolean>;
  run: <T>(action: () => Promise<T>) => Promise<T>;
  close: () => void;
};
const OwnerContext = createContext<OwnerContextValue | null>(null);

export function OwnerProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(hasOwnerToken());
  const [open, setOpen] = useState(false);
  const [resolver, setResolver] = useState<((ok: boolean) => void) | null>(
    null,
  );
  useEffect(() => {
    const unsubscribe = onOwnerTokenChange(setActive);
    return () => {
      unsubscribe();
    };
  }, []);
  function request() {
    if (hasOwnerToken()) return Promise.resolve(true);
    setOpen(true);
    return new Promise<boolean>((resolve) => setResolver(() => resolve));
  }
  function finish(ok: boolean) {
    setOpen(false);
    const resolve = resolver;
    setResolver(null);
    resolve?.(ok);
  }
  async function run<T>(action: () => Promise<T>) {
    if (!hasOwnerToken() && !(await request()))
      throw new ApiRequestError(
        403,
        "OWNER_REQUIRED",
        "افتح صلاحية المالك أولاً",
      );
    try {
      return await action();
    } catch (error) {
      if (
        error instanceof ApiRequestError &&
        (error.status === 401 || error.status === 403)
      )
        clearOwnerToken();
      throw error;
    }
  }
  return (
    <OwnerContext.Provider
      value={{ active, request, run, close: clearOwnerToken }}
    >
      <OwnerVerificationModal open={open} onDone={finish} />
      {children}
    </OwnerContext.Provider>
  );
}

export function useOwner() {
  const context = useContext(OwnerContext);
  if (!context) throw new Error("useOwner must be used inside OwnerProvider");
  return context;
}

/** For components that can also be rendered standalone in tests. */
export function useOptionalOwner() {
  return useContext(OwnerContext);
}

function OwnerVerificationModal({
  open,
  onDone,
}: {
  open: boolean;
  onDone: (ok: boolean) => void;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remaining, setRemaining] = useState<number | null>(null);
  useEffect(() => {
    if (!open) {
      setPassword("");
      setError("");
      setRemaining(null);
    }
  }, [open]);
  async function submit() {
    if (!password || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ token: string }>("/owner/unlock", {
        method: "POST",
        body: { password },
      });
      setOwnerToken(result.token);
      onDone(true);
    } catch (error) {
      if (error instanceof ApiRequestError) {
        const count = error.details?.attempts_remaining;
        setRemaining(typeof count === "number" ? count : null);
        setError(error.messageAr);
      } else setError("تعذر فتح صلاحية المالك");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      title="تحقق من صلاحية المالك"
      subtitle="هذا الإجراء يحتاج إلى كلمة سر المالك."
      size="sm"
      mode="form"
      onClose={() => onDone(false)}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onDone(false)}
          >
            إلغاء
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!password || busy}
            onClick={() => void submit()}
          >
            {busy ? "جارٍ التحقق…" : "تأكيد"}
          </Button>
        </>
      }
    >
      <label className="block text-sm font-semibold text-slate-700">
        كلمة سر المالك
        <input
          autoFocus
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
          }}
          className="mt-2 h-11 w-full rounded-xl border border-slate-300 px-3 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
        />
      </label>
      {error && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {error}
          {remaining !== null && (
            <span className="mt-1 block font-semibold">
              المحاولات المتبقية: {remaining}
            </span>
          )}
        </div>
      )}
    </Modal>
  );
}
