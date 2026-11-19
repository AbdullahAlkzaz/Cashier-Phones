import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";

export function Button({
  variant = "primary",
  className = "",
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "success" | "ghost";
}) {
  const v = {
    primary: "bg-brand text-white hover:bg-brand-dark",
    success: "bg-emerald-600 text-white hover:bg-emerald-700",
    ghost: "bg-white text-slate-700 border border-slate-300 hover:bg-slate-50",
  }[variant];
  return (
    <button
      {...p}
      className={`h-11 px-5 rounded-xl font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-brand/40 ${v} ${className}`}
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
      <span className="block mb-1.5 text-sm font-semibold text-slate-700">
        {label}
      </span>
      {children}
      {error && (
        <span className="block mt-1 text-sm text-red-600">{error}</span>
      )}
    </label>
  );
}

export function Input(p: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...p}
      className={`w-full h-11 px-3 rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand ${p.className ?? ""}`}
    />
  );
}

export function Select(p: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...p}
      className={`w-full h-11 px-3 rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand ${p.className ?? ""}`}
    />
  );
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
      className={`bg-white rounded-xl border border-slate-200 shadow-sm p-6 ${className}`}
    >
      {children}
    </div>
  );
}

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full text-sm text-right">{children}</table>
    </div>
  );
}
