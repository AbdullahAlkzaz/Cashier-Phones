import { describe, expect, it } from "vitest";
import {
  EMPTY_INTAKE,
  addFaultToken,
  appendPatternPoint,
  buildIntakeBody,
  canAcceptDeposit,
  defaultPaymentCode,
  depositLimit,
  isIntakeDirty,
  toLatinDigits,
  toggleAccessory,
  undoPatternPoint,
  validateDeposit,
  validateIntake,
  type IntakeValues,
} from "../src/repairs/logic";
import {
  consumeRepairIntake,
  onRepairIntakeRequest,
  requestRepairIntake,
} from "../src/repairs/intent";

const valid: IntakeValues = {
  ...EMPTY_INTAKE,
  customer_name: " علي ",
  customer_phone: "01012345678",
  device_model: "آيفون 13",
  fault: "شاشة",
};

describe("intake validation", () => {
  it("asks for the four required fields", () => {
    expect(Object.keys(validateIntake(EMPTY_INTAKE)).sort()).toEqual([
      "customer_name",
      "customer_phone",
      "device_model",
      "fault",
    ]);
    expect(validateIntake(valid)).toEqual({});
  });

  it("checks the price and the lock", () => {
    expect(validateIntake({ ...valid, estimated: "abc" }).estimated).toBeDefined();
    expect(validateIntake({ ...valid, estimated: "١٢٠٫٥" })).toEqual({});
    expect(validateIntake({ ...valid, lock_type: "pattern", lock_code: "1-2" }).lock_code).toBeDefined();
    expect(validateIntake({ ...valid, lock_type: "pattern", lock_code: "1-2-3-6" })).toEqual({});
    expect(validateIntake({ ...valid, lock_type: "text", lock_code: "x".repeat(33) }).lock_code).toBeDefined();
  });
});

describe("intake body", () => {
  it("trims, keeps the request id and sends money as piasters", () => {
    const body = buildIntakeBody(
      { ...valid, accessories: "شريحة", estimated: "150.5", notes: " " },
      "req-1234567890123456",
    );
    expect(body).toEqual({
      request_id: "req-1234567890123456",
      customer_name: "علي",
      customer_phone: "01012345678",
      device_model: "آيفون 13",
      fault: "شاشة",
      accessories: "شريحة",
      lock_type: "none",
      estimated_price: 15050,
    });
  });

  it("drops the code when there is no lock", () => {
    const body = buildIntakeBody({ ...valid, lock_type: "none", lock_code: "1234" }, "r");
    expect(body.lock_code).toBeUndefined();
    const pin = buildIntakeBody({ ...valid, lock_type: "text", lock_code: "1234" }, "r");
    expect(pin.lock_code).toBe("1234");
  });
});

describe("intake helpers", () => {
  it("edits chips and digits", () => {
    expect(toggleAccessory("شريحة", "كفر")).toBe("شريحة، كفر");
    expect(toggleAccessory("شريحة، كفر", "شريحة")).toBe("كفر");
    expect(addFaultToken("شاشة", "بطارية")).toBe("شاشة، بطارية");
    expect(addFaultToken("شاشة", "شاشة")).toBe("شاشة");
    expect(toLatinDigits("٠١٠١٢")).toBe("01012");
  });

  it("builds a pattern dot by dot without repeats", () => {
    let code = "";
    for (const dot of [1, 5, 5, 9, 12, 0]) code = appendPatternPoint(code, dot);
    expect(code).toBe("1-5-9");
    expect(undoPatternPoint(code)).toBe("1-5");
    expect(undoPatternPoint("")).toBe("");
  });

  it("knows when the form has data", () => {
    expect(isIntakeDirty(EMPTY_INTAKE)).toBe(false);
    expect(isIntakeDirty({ ...EMPTY_INTAKE, fault: "x" })).toBe(true);
  });
});

describe("deposit", () => {
  it("limits the deposit to what is left of the agreed price", () => {
    expect(depositLimit(50000, 10000)).toBe(40000);
    expect(depositLimit(50000, 60000)).toBe(0);
    expect(depositLimit(null, 100)).toBeNull();
  });

  it("validates the amount", () => {
    expect(validateDeposit("", 1000).error).toBeTruthy();
    expect(validateDeposit("0", 1000).error).toBeTruthy();
    expect(validateDeposit("10.01", 1000).error).toContain("أكبر");
    expect(validateDeposit("١٠", 1000)).toEqual({ amount: 1000, error: null });
    expect(validateDeposit("5000", null)).toEqual({ amount: 500000, error: null });
  });

  it("only open tickets take a deposit; repair account is the default", () => {
    expect(canAcceptDeposit("received")).toBe(true);
    expect(canAcceptDeposit("ready")).toBe(true);
    expect(canAcceptDeposit("delivered")).toBe(false);
    expect(canAcceptDeposit("cancelled")).toBe(false);
    expect(defaultPaymentCode([{ code: "cash" }, { code: "repair" }])).toBe("repair");
    expect(defaultPaymentCode([{ code: "cash" }])).toBe("cash");
    expect(defaultPaymentCode([])).toBeNull();
  });
});

describe("intake request from the + button", () => {
  it("is delivered once and expires", () => {
    let calls = 0;
    const off = onRepairIntakeRequest(() => {
      calls += 1;
    });
    requestRepairIntake(1000);
    expect(calls).toBe(1);
    expect(consumeRepairIntake(2000)).toBe(true);
    expect(consumeRepairIntake(2000)).toBe(false);
    requestRepairIntake(1000);
    expect(consumeRepairIntake(1000 + 60_000)).toBe(false);
    off();
    requestRepairIntake(1000);
    expect(calls).toBe(2);
    consumeRepairIntake(1000);
  });
});
