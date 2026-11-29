import { describe, expect, it } from "vitest";
import { isCashAccount, paymentAccountLabel } from "./paymentAccounts";

describe("paymentAccountLabel", () => {
  it("يعرض خزنة المحل كنقدي دون تغيير الاسم في البيانات", () => {
    const account = { id: 1, code: "shop", type: "cash", name: "خزنة المحل" };
    expect(paymentAccountLabel(account)).toBe("نقدي");
    expect(account.name).toBe("خزنة المحل");
    expect(isCashAccount(account)).toBe(true);
  });

  it("يعرض خزنة الصيانة كنقدي في شاشات الصيانة فقط", () => {
    const account = { id: 2, code: "repair", type: "cash", name: "خزنة الصيانة" };
    expect(paymentAccountLabel(account, { context: "repairs" })).toBe("نقدي");
    expect(paymentAccountLabel(account)).toBe("خزنة الصيانة");
  });

  it("يختصر لقب الاسترداد بدون تكرار اسم الخزنة", () => {
    expect(
      paymentAccountLabel(
        { id: 1, code: "shop", type: "cash", name: "خزنة المحل" },
        { prefix: "استرداد نقدي" },
      ),
    ).toBe("استرداد نقدي");
    expect(
      paymentAccountLabel(
        { id: 3, code: "wallet", type: "wallet", name: "فودافون كاش" },
        { prefix: "استرداد" },
      ),
    ).toBe("استرداد · فودافون كاش");
  });

  it("يستخدم النوع أو المعرّف عند غياب الاسم دون مقارنة بالنص العربي", () => {
    expect(paymentAccountLabel({ code: "shop", type: "cash" })).toBe("نقدي");
    expect(paymentAccountLabel({ code: "instapay_3", type: "instapay" })).toBe("إنستاباي");
    expect(paymentAccountLabel({ code: "wallet_4", type: "wallet" })).toBe("محفظة");
  });

  it("يحتفظ بالأسماء الحقيقية للحسابات غير النقدية والمحافظ", () => {
    expect(paymentAccountLabel({ code: "main", type: "cash", name: "الخزنة الرئيسية" })).toBe(
      "الخزنة الرئيسية",
    );
    expect(paymentAccountLabel({ code: "instapay", type: "instapay", name: "إنستاباي" })).toBe(
      "إنستاباي",
    );
    expect(paymentAccountLabel(null)).toBe("—");
  });
});
