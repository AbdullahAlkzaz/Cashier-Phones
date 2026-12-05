export interface StepperStep {
  key: string;
  label: string;
}

export type StepState = "done" | "current" | "pending";

export function getStepperState(
  steps: StepperStep[],
  currentKey: string,
  index: number,
): StepState {
  const currentIndex = steps.findIndex((s) => s.key === currentKey);
  if (currentIndex < 0) return "pending";
  if (index < currentIndex) return "done";
  if (index === currentIndex) return "current";
  return "pending";
}
