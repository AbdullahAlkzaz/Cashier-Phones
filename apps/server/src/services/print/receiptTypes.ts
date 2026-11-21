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
  /** Prepared PNG (already monochrome, already sized) or undefined. */
  logoPng?: Buffer;
  logoWidth?: number;
  logoHeight?: number;
}
