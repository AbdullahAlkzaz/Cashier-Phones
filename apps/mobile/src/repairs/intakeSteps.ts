/** Steps of the phone intake form and which step each validated field lives on. */

export type IntakeStepKey = "customer" | "device" | "lock" | "review";

export const INTAKE_STEPS: Array<{ key: IntakeStepKey; label: string }> = [
  { key: "customer", label: "العميل" },
  { key: "device", label: "الجهاز والعطل" },
  { key: "lock", label: "القفل" },
  { key: "review", label: "السعر والمراجعة" },
];

const FIELD_STEP: Record<string, IntakeStepKey> = {
  customer_phone: "customer",
  customer_name: "customer",
  device_model: "device",
  fault: "device",
  lock_code: "lock",
  estimated: "review",
};

/** A field the form does not know about is shown on the last step. */
export function stepOfField(field: string): IntakeStepKey {
  return FIELD_STEP[field] ?? "review";
}

/** Only the errors that belong to one step. */
export function errorsForStep(
  step: IntakeStepKey,
  errors: Record<string, string>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [field, message] of Object.entries(errors)) {
    if (stepOfField(field) === step) result[field] = message;
  }
  return result;
}

/** The first step (in form order) that has an error; null when there is none. */
export function firstStepWithErrors(errors: Record<string, string>): IntakeStepKey | null {
  const fields = Object.keys(errors);
  for (const step of INTAKE_STEPS) {
    if (fields.some((field) => stepOfField(field) === step.key)) return step.key;
  }
  return null;
}
