/** Pure helpers for repair price-change requests (mirrors desktop PriceDialog rules). */
import { egpToPiasters } from "@cashier/shared";

export const QUICK_REASONS = ["قطعة إضافية", "عطل جديد", "خصم للعميل", "تصحيح خطأ"] as const;

export type PriceChannel = "phone" | "in_person" | "message";

export interface PriceRequestInput {
  text: string;
  reason: string;
  agreed: number | null;
  held: number;
}

export interface PriceRequestCheck {
  newPrice: number | null;
  diff: number | null;
  error: string | null;
  reasonError: string | null;
}

export function validatePriceRequest(input: PriceRequestInput): PriceRequestCheck {
  const newPrice = egpToPiasters(input.text);
  const reasonError = input.reason.trim() ? null : "اكتب سبب تعديل السعر";
  if (newPrice === null || newPrice <= 0) {
    return { newPrice: null, diff: null, error: "اكتب سعرًا جديدًا صحيحًا", reasonError };
  }
  if (input.agreed !== null && newPrice === input.agreed) {
    return { newPrice, diff: 0, error: "السعر الجديد هو نفس السعر الحالي", reasonError };
  }
  if (newPrice < input.held) {
    return { newPrice, diff: input.agreed === null ? null : newPrice - input.agreed, error: "السعر أقل من العربون المحتجز", reasonError };
  }
  return {
    newPrice,
    diff: input.agreed === null ? null : newPrice - input.agreed,
    error: null,
    reasonError,
  };
}

export function priceDiffLabel(diff: number | null): string | null {
  if (diff === null || diff === 0) return null;
  const pounds = Math.abs(diff) / 100;
  const text = Number.isInteger(pounds) ? String(pounds) : pounds.toFixed(2);
  return diff > 0 ? `+${text}` : `-${text}`;
}
