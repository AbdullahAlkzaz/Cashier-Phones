/** Pure helpers for delivering a repaired device. Same rules as the server (POST /repairs/:id/deliver). */
import { egpToPiasters } from "@cashier/shared";

export interface DeliveryTicket {
  final_price: number | null;
  estimated_price: number | null;
  deposits_paid: number;
  refunded: number;
}

/** Agreed price = final when set, otherwise the estimate (piasters); null = nothing agreed yet. */
export function deliveryAgreed(ticket: DeliveryTicket): number | null {
  return ticket.final_price ?? ticket.estimated_price;
}

/** Deposit still held on the ticket: deposits minus refunds. */
export function deliveryHeld(ticket: DeliveryTicket): number {
  return ticket.deposits_paid - ticket.refunded;
}

/** Piasters as the text of an amount in pounds, e.g. 130000 -> "1300", 130050 -> "1300.50". */
export function piastersToEgpText(piasters: number | null): string {
  if (piasters === null) return "";
  const pounds = piasters / 100;
  return Number.isInteger(pounds) ? String(pounds) : pounds.toFixed(2);
}

export function defaultDeliverText(ticket: DeliveryTicket): string {
  return piastersToEgpText(deliveryAgreed(ticket));
}

export interface DeliveryCheck {
  finalPrice: number | null;
  /** Still to collect now: final price minus the held deposit. */
  due: number | null;
  error: string | null;
}

export function validateDelivery(text: string, ticket: DeliveryTicket): DeliveryCheck {
  const finalPrice = egpToPiasters(text);
  if (finalPrice === null || finalPrice <= 0)
    return { finalPrice: null, due: null, error: "اكتب السعر النهائي" };
  const agreed = deliveryAgreed(ticket);
  if (agreed !== null && finalPrice > agreed)
    return {
      finalPrice,
      due: null,
      error: "السعر أعلى من المتفق عليه. لازم موافقة العميل على تعديل السعر الأول.",
    };
  const due = finalPrice - deliveryHeld(ticket);
  if (due < 0)
    return {
      finalPrice,
      due,
      error: "العربون أكبر من السعر النهائي. عدّل السعر أو ألغِ التذكرة مع إرجاع.",
    };
  return { finalPrice, due, error: null };
}
