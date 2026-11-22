export interface ReceiptShop {
  name: string;
  phone: string;
  phone2: string;
  address: string;
  footer: string;
  warrantyText: string;
  qrEnabled: boolean;
  qrValue: string;
  qrCaption: string;
}

export interface ReceiptItem {
  name: string;
  imei?: string;
  qty: number;
  unitPrice: number; // piasters
  discount: number; // piasters
  lineTotal: number; // piasters
}

export interface ReceiptData {
  shop: ReceiptShop;
  /** Heading; defaults to "فاتورة بيع". */
  title?: string;
  /** 0 = no invoice number (test page). */
  number: number;
  dateText: string;
  items: ReceiptItem[];
  subtotal: number;
  discount: number;
  taxRateBp: number;
  tax: number;
  total: number;
  warrantyDays: number;
  /** "qty-only": items table shows name and quantity only (repair receipts never show part prices). */
  itemsMode?: "qty-only";
  /** Heading printed above the items table (repair receipts: used parts). */
  itemsTitle?: string;
  /** Label before the number; defaults to "رقم الفاتورة". */
  numberLabel?: string;
  /** Rows of a label/value table printed before the items table (repair receipts). */
  infoLines?: Array<{ label: string; value: string }>;
  /** When present, replaces the sale totals/payment block. */
  summaryLines?: Array<{ label: string; value: string; bold?: boolean }>;
  /** How it was paid. Missing/empty = a single cash payment (the old receipt). */
  payments?: Array<{ label: string; amount: number }> | undefined;
  /** Prepared PNG (already monochrome, already sized) or undefined. */
  logoPng?: Buffer;
  logoWidth?: number;
  logoHeight?: number;
}
