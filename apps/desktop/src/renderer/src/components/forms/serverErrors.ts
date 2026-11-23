import type { ApiRequestError } from "../../lib/api";
import type { FieldSpec, FormError } from "./useFormValidation";

/** Maps the server's VALIDATION `fields` to FormErrors (link: path → fieldId). */
export function serverErrorsToFormErrors(error: ApiRequestError, specs: FieldSpec[]): FormError[] {
  return (error.fields ?? []).map((f) => {
    const spec = specs.find((s) => {
      if (s.path) return f.path === s.path || f.path.startsWith(s.path + ".");
      return s.id === f.path;
    });
    return {
      fieldId: spec?.id ?? (f.path || "field"),
      label: spec?.label ?? (f.path || "الحقل"),
      message: f.message_ar,
    };
  });
}
