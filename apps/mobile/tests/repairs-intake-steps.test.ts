import { describe, expect, it } from "vitest";
import {
  INTAKE_STEPS,
  errorsForStep,
  firstStepWithErrors,
  stepOfField,
} from "../src/repairs/intakeSteps";
import { EMPTY_INTAKE, validateIntake } from "../src/repairs/logic";

describe("intake steps", () => {
  it("lists the four steps in order", () => {
    expect(INTAKE_STEPS.map((step) => step.key)).toEqual(["customer", "device", "lock", "review"]);
  });

  it("places every validated field on a step", () => {
    expect(stepOfField("customer_phone")).toBe("customer");
    expect(stepOfField("customer_name")).toBe("customer");
    expect(stepOfField("device_model")).toBe("device");
    expect(stepOfField("fault")).toBe("device");
    expect(stepOfField("lock_code")).toBe("lock");
    expect(stepOfField("estimated")).toBe("review");
    expect(stepOfField("something_new")).toBe("review");
  });

  it("keeps only the errors of the current step", () => {
    const all = validateIntake(EMPTY_INTAKE);
    expect(Object.keys(errorsForStep("customer", all)).sort()).toEqual(["customer_name", "customer_phone"]);
    expect(Object.keys(errorsForStep("device", all)).sort()).toEqual(["device_model", "fault"]);
    expect(errorsForStep("lock", all)).toEqual({});
    expect(errorsForStep("review", all)).toEqual({});
  });

  it("finds the first step that has an error, in form order", () => {
    expect(firstStepWithErrors({})).toBeNull();
    expect(firstStepWithErrors({ estimated: "x", fault: "x" })).toBe("device");
    expect(firstStepWithErrors({ lock_code: "x", estimated: "x" })).toBe("lock");
    expect(firstStepWithErrors(validateIntake(EMPTY_INTAKE))).toBe("customer");
  });
});
