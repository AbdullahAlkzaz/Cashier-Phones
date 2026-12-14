import { beforeEach, describe, expect, it } from "vitest";
import {
  claimRepairAutoPrint,
  repairPrintButtonLabel,
  repairPrintStatusLine,
  resetRepairAutoPrint,
} from "../src/repairs/repairPrint";

describe("claimRepairAutoPrint", () => {
  beforeEach(() => resetRepairAutoPrint());

  it("allows each automatic print once per ticket and kind", () => {
    expect(claimRepairAutoPrint(5, "sticker")).toBe(true);
    expect(claimRepairAutoPrint(5, "sticker")).toBe(false);
    expect(claimRepairAutoPrint(5, "receipt")).toBe(true);
    expect(claimRepairAutoPrint(5, "receipt")).toBe(false);
  });

  it("tracks tickets separately", () => {
    expect(claimRepairAutoPrint(1, "receipt")).toBe(true);
    expect(claimRepairAutoPrint(2, "receipt")).toBe(true);
    expect(claimRepairAutoPrint(1, "receipt")).toBe(false);
  });
});

describe("repairPrintButtonLabel", () => {
  it("changes with the state", () => {
    expect(repairPrintButtonLabel("receipt", "idle")).toBe("طباعة الإيصال");
    expect(repairPrintButtonLabel("sticker", "idle")).toBe("طباعة الاستيكر");
    expect(repairPrintButtonLabel("receipt", "printing")).toBe("جارٍ الطباعة...");
    expect(repairPrintButtonLabel("receipt", "sent")).toBe("طباعة الإيصال مرة أخرى");
    expect(repairPrintButtonLabel("sticker", "failed")).toBe("إعادة طباعة الاستيكر");
    expect(repairPrintButtonLabel("sticker", "unknown")).toBe("إعادة طباعة الاستيكر");
  });
});

describe("repairPrintStatusLine", () => {
  it("shows nothing before a print", () => {
    expect(repairPrintStatusLine("receipt", { status: "idle", message: null })).toBeNull();
  });

  it("says the job went to the print queue, not that paper came out", () => {
    const line = repairPrintStatusLine("sticker", { status: "sent", message: null });
    expect(line).toEqual({ tone: "ok", text: "تم إرسال الاستيكر لطابور الطباعة" });
  });

  it("includes the reason for a failure", () => {
    const line = repairPrintStatusLine("receipt", { status: "failed", message: "تعذر الاتصال بالطابعة." });
    expect(line?.tone).toBe("error");
    expect(line?.text).toContain("تعذرت طباعة الإيصال");
    expect(line?.text).toContain("تعذر الاتصال بالطابعة.");
  });

  it("warns instead of failing when the result is unknown", () => {
    const line = repairPrintStatusLine("receipt", { status: "unknown", message: "شوف الطابعة." });
    expect(line?.tone).toBe("warn");
  });

  it("shows progress", () => {
    expect(repairPrintStatusLine("receipt", { status: "printing", message: null })?.tone).toBe("info");
  });
});
