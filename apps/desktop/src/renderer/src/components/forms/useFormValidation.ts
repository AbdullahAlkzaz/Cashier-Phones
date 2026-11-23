import { useCallback, useRef, useState } from "react";
import type { ZodIssue, ZodType } from "@cashier/shared";

/** A validation problem bound to a stable form field id. */
export interface FormError {
  /** FormField id (and aria-describedby target). */
  fieldId: string;
  /** Arabic label of the field, for the summary line. */
  label: string;
  /** Arabic error message. */
  message: string;
}

/** Maps a Zod issue to a FormError — specs match by `path ?? id` against the issue path. */
export interface FieldSpec {
  id: string;
  label: string;
  /** Zod path (dotted); defaults to the id. */
  path?: string;
}

function issueToError(issue: ZodIssue, specs: FieldSpec[]): FormError {
  const path = (issue.path ?? []).map((p) => String(p)).join(".");
  const spec = specs.find((s) => (s.path ?? s.id) === path);
  return {
    fieldId: spec?.id ?? (path || "field"),
    label: spec?.label ?? (path || "الحقل"),
    message: issue.message,
  };
}

/** Runs the shared Zod rules + local rules; returns the errors ordered by field appearance. */
export function validateForm(
  specs: FieldSpec[],
  schema: ZodType | null,
  data: unknown,
  local: FormError[] = [],
): FormError[] {
  const found = [...local];
  if (schema) {
    const result = schema.safeParse(data);
    if (!result.success) for (const issue of result.error.issues) found.push(issueToError(issue, specs));
  }
  const order = new Map(specs.map((s, i) => [s.id, i] as const));
  found.sort((a, b) => (order.get(a.fieldId) ?? 1000) - (order.get(b.fieldId) ?? 1000));
  return found;
}

/** Collects validation errors as a list; validate() runs Zod + local rules and stores the result. */
export function useFormValidation() {
  const [errors, setErrors] = useState<FormError[]>([]);
  const errorsRef = useRef<FormError[]>(errors);
  errorsRef.current = errors;

  const validate = useCallback(
    (specs: FieldSpec[], schema: ZodType | null, data: unknown, local: FormError[] = []) => {
      const list = validateForm(specs, schema, data, local);
      setErrors(list);
      return list;
    },
    [],
  );
  /** Clears one field's error (call it when the user edits). */
  const clear = useCallback(
    (fieldId: string) => setErrors((prev) => prev.filter((e) => e.fieldId !== fieldId)),
    [],
  );
  /** Errors of one field (for FormField display). */
  const of = useCallback((fieldId: string) => errorsRef.current.filter((e) => e.fieldId === fieldId), []);
  const has = useCallback((fieldId: string) => errorsRef.current.some((e) => e.fieldId === fieldId), []);
  const first = useCallback(() => errorsRef.current[0], []);
  const focusFirst = useCallback(() => {
    const f = errorsRef.current[0];
    if (f) document.getElementById(f.fieldId)?.focus();
  }, []);

  return { errors, setErrors, validate, clear, of, has, first, focusFirst };
}
