import type { Phase, Scope } from "./stocktakeTypes";

export const PHASE_LABEL: Record<Phase, string> = {
  counting: "جاري العدّ",
  review: "بانتظار المراجعة",
  completed: "معتمد",
  cancelled: "ملغي",
};

export const PHASE_TONE: Record<Phase, "blue" | "amber" | "green" | "slate"> = {
  counting: "blue",
  review: "amber",
  completed: "green",
  cancelled: "slate",
};

export const SCOPE_LABEL: Record<Scope, string> = {
  all: "المنتجات والهواتف",
  products: "المنتجات فقط",
  phones: "الهواتف فقط",
};

export const RESOLUTION_LABEL: Record<string, string> = {
  applied: "تم تسجيل الفرق",
  unchanged: "بدون فرق",
  skipped_changed: "تخطّى: الرصيد اتغيّر",
  skipped_uncounted: "لم يُعدّ",
  found: "موجود",
  missing_marked: "اتعلّم مفقود",
  skipped_not_in_stock: "تخطّى: لم يعد بالمخزون",
  anomaly_noted: "للتحقيق",
};

export const PHONE_STATUS_LABEL: Record<string, string> = {
  in_stock: "في المخزون",
  sold: "مباع",
  returned_to_supplier: "مرتجع للمورد",
  damaged: "تالف",
  reserved: "محجوز",
  missing: "مفقود",
};

export const CONDITION_LABEL: Record<string, string> = { new: "جديد", used: "مستعمل" };
