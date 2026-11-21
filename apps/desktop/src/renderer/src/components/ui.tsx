import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";
import type { LucideIcon } from "lucide-react";

export function Button({
  variant = "primary",
  className = "",
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "success" | "ghost";
}) {
  const v = {
    primary:
      "bg-brand text-white shadow-[0_4px_12px_rgba(47,85,212,.28)] hover:bg-brand-dark",
    success: "bg-emerald-600 text-white hover:bg-emerald-700",
    ghost: "bg-transparent text-slate-600 border border-line hover:bg-white",
  }[variant];
  return (
    <button
      {...p}
      className={`${/(^|\s)h-/.test(className) ? "" : "h-[46px]"} ${/(^|\s)px-/.test(className) ? "" : "px-5"} inline-flex items-center justify-center whitespace-nowrap rounded-xl font-bold transition disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${v} ${className}`}
    />
  );
}

export function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="block mb-1.5 text-[13px] font-semibold text-slate-600">
        {label}
      </span>
      {children}
      {error && (
        <span className="block mt-1 text-sm text-red-600">{error}</span>
      )}
    </label>
  );
}

const fieldClass =
  "w-full h-[46px] px-3.5 rounded-xl border border-line bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand";

export function Input(p: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={`${fieldClass} ${p.className ?? ""}`} />;
}

export function Select(p: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={`${fieldClass} ${p.className ?? ""}`} />;
}

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`bg-white rounded-[20px] border border-slate-200 shadow-sm p-6 [&>div.tbl]:rounded-none [&>div.tbl]:border-0 ${className}`}
    >
      {children}
    </div>
  );
}

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="tbl overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full text-sm text-right [&_thead]:bg-slate-50 [&_th]:font-semibold [&_th]:text-slate-600">
        {children}
      </table>
    </div>
  );
}

export function IconButton({
  icon: Icon,
  label,
  variant = "ghost",
  className = "",
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  label: string;
  variant?: "primary" | "success" | "ghost";
}) {
  return (
    <Button
      {...p}
      variant={variant}
      title={label}
      aria-label={label}
      className={`w-[46px] px-0 ${className}`}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
    </Button>
  );
}
