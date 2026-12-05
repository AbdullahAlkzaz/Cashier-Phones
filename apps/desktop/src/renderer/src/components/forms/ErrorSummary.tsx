import type { useFormValidation } from "./useFormValidation";

/**
 * Red box above the submit button (sticky on long screens): "N مشكلة لازم تتصلح",
 * one line per error; each line scrolls/focuses its field. Disappears when the errors are fixed.
 * `showDetails={false}` keeps the clickable summary but leaves the message only under the field
 * (used by the small deposit/delivery dialogs so the same text is not repeated).
 */
export function ErrorSummary({
  form,
  showDetails = true,
}: {
  form: ReturnType<typeof useFormValidation>;
  showDetails?: boolean;
}) {
  const { errors } = form;
  if (!errors.length) return null;
  return (
    <div
      role="alert"
      className="sticky top-2 z-10 mb-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm"
    >
      <div className="mb-1.5 font-semibold text-red-700">
        فيه {errors.length} مشكلة لازم تتصلح
      </div>
      <ul className="space-y-0.5">
        {errors.map((e) => (
          <li key={e.fieldId}>
            <button
              type="button"
              className="block w-full text-right text-red-700 underline underline-offset-2 hover:text-red-800"
              onClick={() => document.getElementById(e.fieldId)?.focus()}
            >
              {showDetails ? `${e.label}: ${e.message}` : e.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
