import type { ReceiptData } from "../src/services/print/receiptTypes.js";
export const sample: ReceiptData = {
  shop: {
    name: "موبايلات النور",
    phone: "01012345678", phone2: "01198765432",
    address: "شارع الجمهورية، أمام البنك الأهلي، القاهرة",
    footer: "شكرًا لثقتكم - لا يُسترد ولا يُستبدل بعد 14 يومًا",
    warrantyText: "الضمان لا يشمل الكسر أو السوائل أو سوء الاستخدام.",
    qrEnabled: true, qrValue: "https://wa.me/201012345678", qrCaption: "تواصل معنا على واتساب",
  },
  number: 1042, dateText: "2026/11/21 14:05",
  items: [
    { name: "Samsung Galaxy A15 128GB أسود", imei: "356938035643809", qty: 1, unitPrice: 685000, discount: 5000, lineTotal: 680000 },
    { name: "شاحن سريع أصلي 25 وات مع كابل Type-C وضمان من المصنع", qty: 2, unitPrice: 25050, discount: 0, lineTotal: 50100 },
    { name: "جراب حماية شفاف", qty: 3, unitPrice: 5000, discount: 0, lineTotal: 15000 },
  ],
  subtotal: 750100, discount: 5000, taxRateBp: 1400, tax: 104314, total: 849414, warrantyDays: 365,
};
