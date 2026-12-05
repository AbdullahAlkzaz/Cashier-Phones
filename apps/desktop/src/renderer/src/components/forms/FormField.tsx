import { cloneElement, type ReactElement, type ReactNode } from "react";
import type { useFormValidation } from "./useFormValidation";

/**
 * Wraps one form field: stable id, label on top, error text under the field (red),
 * aria-invalid + aria-describedby for a11y, and the field's error clears as the user edits.
 */
export function FormField({
  id,
  label,
  form,
  children,
  action,
}: {
  id: string;
  label: string;
  form: ReturnType<typeof useFormValidation>;
  children: ReactElement;
  action?: ReactNode;
}) {
  const err = form.of(id)[0];
  const prevOnChange = (children.props as { onChange?: (e: unknown) => void }).onChange;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const child = cloneElement(children as ReactElement<any>, {
    id,
    "aria-invalid": err ? true : undefined,
    "aria-describedby": err ? `${id}-err` : undefined,
    onChange: (e: unknown) => {
      prevOnChange?.(e);
      if (err) form.clear(id);
    },
  });
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[13px] font-semibold text-slate-600">
        {label}
      </label>
      {action ? <div className="flex items-center gap-2">{child}{action}</div> : child}
      {err && (
        <div id={`${id}-err`} role="alert" className="text-sm text-red-600">
          {err.message}
        </div>
      )}
    </div>
  );
}
