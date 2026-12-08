import { formatEGP } from "@cashier/shared";

export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    public messageAr: string,
    public details?: Record<string, unknown>,
    /** Optional Zod-style path (e.g. "items.0.imei") — the UI shows this error on the field. */
    public field?: string,
  ) {
    super(code);
  }
}
export const Errors = {
  notSetup: () => new AppError(409, "NOT_SETUP", "النظام لم يتم إعداده بعد"),
  alreadySetup: () =>
    new AppError(409, "ALREADY_SETUP", "تم إعداد النظام من قبل"),
  badLanKey: () => new AppError(401, "BAD_ACCESS_KEY", "مفتاح الشبكة غير صحيح"),
  lanKeyScope: () =>
    new AppError(
      403,
      "LAN_KEY_SCOPE",
      "مفتاح الشبكة يسمح بالربط فقط. أكمل ربط الجهاز ثم سجّل الدخول",
    ),
  ownerRequired: () =>
    new AppError(403, "OWNER_REQUIRED", "هذه العملية تتطلب كلمة سر المالك"),
  expenseImageOwnerOnly: () =>
    new AppError(
      403,
      "EXPENSE_IMAGE_OWNER_ONLY",
      "تغيير صورة الفاتورة أو حذفها للمالك فقط",
    ),
  permissionRequired: () =>
    new AppError(403, "PERMISSION_REQUIRED", "لا تملك صلاحية هذه العملية"),
  authNotReady: (missing?: string[]) =>
    new AppError(
      409,
      "AUTH_NOT_READY",
      missing?.length
        ? `لا يمكن التفعيل: ${missing.join("، ")}`
        : "فعّل تسجيل الدخول بعد إضافة كاشير نشط له PIN",
      missing?.length ? { missing } : undefined,
    ),
  badPassword: (remaining?: number) =>
    new AppError(
      401,
      "BAD_PASSWORD",
      "كلمة السر غير صحيحة",
      remaining === undefined ? undefined : { attempts_remaining: remaining },
    ),
  locked: (secs: number) =>
    new AppError(429, "LOCKED", `محاولات كثيرة. حاول بعد ${secs} ثانية`),
  rateLimited: () =>
    new AppError(429, "RATE_LIMITED", "طلبات كثيرة. حاول بعد قليل"),
  /** Deliberately identical for PIN and password failures: no hint about the mode. */
  badSecret: (remaining?: number) =>
    new AppError(
      401,
      "BAD_SECRET",
      "رمز الدخول غير صحيح",
      remaining === undefined ? undefined : { attempts_remaining: remaining },
    ),
  /** Unified remote-login failure (no hint about role/mode/remote). */
  badLogin: () =>
    new AppError(401, "BAD_LOGIN", "بيانات الدخول غير صحيحة"),
  pinInUse: () =>
    new AppError(
      400,
      "PIN_IN_USE",
      "هذا الرمز مستخدم، اختر رمزًا آخر",
      undefined,
      "pin",
    ),
  badRecovery: () =>
    new AppError(401, "BAD_RECOVERY_CODE", "كود الاسترجاع غير صحيح"),
  localOnly: () =>
    new AppError(403, "LOCAL_ONLY", "هذه العملية متاحة من جهاز الكاشير فقط"),
  remoteNeedsAuth: () =>
    new AppError(
      403,
      "REMOTE_NEEDS_AUTH",
      "الوصول من خارج المحل يتطلب تفعيل نظام الدخول",
    ),
  remoteOwnerOnly: () =>
    new AppError(403, "REMOTE_OWNER_ONLY", "الوصول البعيد متاح للمالك فقط"),
  remotePasswordOnly: () =>
    new AppError(
      400,
      "REMOTE_PASSWORD_ONLY",
      "عند الوصول البعيد استخدم كلمة سر المالك فقط",
    ),
  remoteActionBlocked: () =>
    new AppError(
      403,
      "REMOTE_ACTION_BLOCKED",
      "هذه العملية غير متاحة عبر الوصول البعيد",
    ),
  setupFailed: () =>
    new AppError(
      500,
      "SETUP_FAILED",
      "تعذر حفظ الإعداد الأولي. راجع سجل الخادم وحاول مرة أخرى",
    ),
  categoryNotFound: () =>
    new AppError(404, "CATEGORY_NOT_FOUND", "التصنيف غير موجود"),
  categoryInUse: () =>
    new AppError(409, "CATEGORY_IN_USE", "لا يمكن حذف تصنيف مرتبط بمنتجات"),
  productNotFound: () =>
    new AppError(404, "PRODUCT_NOT_FOUND", "المنتج غير موجود"),
  productInUse: () =>
    new AppError(
      409,
      "PRODUCT_IN_USE",
      "لا يمكن تعطيل هذا المنتج لأنه مرتبط بحركات أو مستندات",
    ),
  phoneNotFound: () => new AppError(404, "PHONE_NOT_FOUND", "الهاتف غير موجود"),
  duplicateImei: () =>
    new AppError(409, "DUPLICATE_IMEI", "رقم IMEI مسجل من قبل"),
  duplicateProductCode: () =>
    new AppError(
      409,
      "DUPLICATE_PRODUCT_CODE",
      "كود المنتج أو الباركود مستخدم من قبل",
    ),
  invalidId: () => new AppError(400, "INVALID_ID", "المعرّف غير صحيح"),
  supplierNotFound: () =>
    new AppError(404, "SUPPLIER_NOT_FOUND", "المورد غير موجود"),
  supplierInactive: () =>
    new AppError(
      409,
      "SUPPLIER_INACTIVE",
      "المورد معطل. فعّله أو اختر مورداً آخر",
    ),
  duplicateSupplier: () =>
    new AppError(409, "DUPLICATE_SUPPLIER", "اسم المورد مستخدم من قبل"),
  supplierNoChange: () =>
    new AppError(400, "SUPPLIER_NO_CHANGE", "لا يوجد تغيير في بيانات المورد"),
  supplierScheduleNotFound: () =>
    new AppError(404, "SUPPLIER_SCHEDULE_NOT_FOUND", "موعد السداد غير موجود"),
  supplierSchedulePastDate: () =>
    new AppError(
      400,
      "SUPPLIER_SCHEDULE_PAST_DATE",
      "موعد التأجيل يجب أن يكون في يوم قادم",
      undefined,
      "due_date",
    ),
  supplierScheduleClosed: () =>
    new AppError(
      409,
      "SUPPLIER_SCHEDULE_CLOSED",
      "تم سداد هذا الموعد أو إلغاؤه بالفعل",
    ),
  supplierScheduleNoChange: () =>
    new AppError(400, "SUPPLIER_SCHEDULE_NO_CHANGE", "لا يوجد تغيير في موعد السداد"),
  attachmentMissing: () =>
    new AppError(400, "ATTACHMENT_MISSING", "لم يتم اختيار ملف"),
  attachmentInvalid: () =>
    new AppError(400, "ATTACHMENT_INVALID", "نوع الملف غير مسموح. المسموح: صورة JPEG أو PNG أو WebP أو PDF"),
  attachmentTooLarge: () =>
    new AppError(413, "ATTACHMENT_TOO_LARGE", "حجم الملف أكبر من 10 ميجا"),
  attachmentLimit: () =>
    new AppError(409, "ATTACHMENT_LIMIT", "الحد الأقصى 5 مرفقات للفاتورة"),
  attachmentNotFound: () =>
    new AppError(404, "ATTACHMENT_NOT_FOUND", "المرفق غير موجود"),
  purchaseVoided: () =>
    new AppError(409, "PURCHASE_VOIDED", "لا يمكن تعديل فاتورة ملغاة"),
  purchaseNoChange: () =>
    new AppError(400, "PURCHASE_NO_CHANGE", "لا يوجد تغيير في بيانات الفاتورة"),
  supplierRequired: () =>
    new AppError(400, "SUPPLIER_REQUIRED", "يجب اختيار المورد قبل اعتماد الفاتورة"),
  purchaseNotFound: () =>
    new AppError(404, "PURCHASE_NOT_FOUND", "فاتورة الشراء غير موجودة"),
  purchaseItemsKindMismatch: () =>
    new AppError(
      400,
      "PURCHASE_ITEMS_KIND_MISMATCH",
      "نوع الأصناف لا يطابق نوع فاتورة الشراء",
    ),
  productNotPurchasable: () =>
    new AppError(400, "PRODUCT_NOT_PURCHASABLE", "المنتج غير موجود أو غير نشط"),
  shopAccountMissing: () =>
    new AppError(500, "SHOP_ACCOUNT_MISSING", "خزينة المحل غير مهيأة"),
  purchaseTotalInvalid: () =>
    new AppError(
      400,
      "PURCHASE_TOTAL_INVALID",
      "إجمالي فاتورة الشراء غير صحيح",
    ),
  saleItemsKindMismatch: () =>
    new AppError(
      400,
      "SALE_ITEMS_KIND_MISMATCH",
      "نوع الأصناف لا يطابق نوع فاتورة البيع",
    ),
  saleProductNotAvailable: () =>
    new AppError(
      409,
      "SALE_PRODUCT_NOT_AVAILABLE",
      "المنتج غير موجود أو غير نشط",
    ),
  insufficientStock: () =>
    new AppError(
      409,
      "INSUFFICIENT_STOCK",
      "الكمية المطلوبة أكبر من الرصيد المتاح",
    ),
  salePriceChanged: () =>
    new AppError(
      409,
      "SALE_PRICE_CHANGED",
      "سعر البيع تغير. راجع السعر الحالي قبل الاعتماد",
    ),
  phoneNotAvailable: () =>
    new AppError(
      409,
      "PHONE_NOT_AVAILABLE",
      "الهاتف غير متاح للبيع أو تم بيعه من قبل",
    ),
  saleTotalInvalid: () =>
    new AppError(400, "SALE_TOTAL_INVALID", "إجمالي فاتورة البيع غير صحيح"),
  duplicateSaleItem: () =>
    new AppError(
      400,
      "DUPLICATE_SALE_ITEM",
      "لا يمكن إضافة الصنف نفسه أكثر من مرة",
    ),
  saleNotFound: () =>
    new AppError(404, "SALE_NOT_FOUND", "فاتورة البيع غير موجودة"),
  saleReturnRequiresInvoice: () =>
    new AppError(400, "SALE_RETURN_REQUIRES_INVOICE", "المرتجع لازم يكون من فاتورة", undefined, "sales_invoice_id"),
  returnInvoiceVoided: () =>
    new AppError(409, "RETURN_INVOICE_VOIDED", "لا يمكن عمل مرتجع على فاتورة ملغاة"),
  returnItemInvalid: () =>
    new AppError(400, "RETURN_ITEM_INVALID", "بند المرتجع لا يخص هذه الفاتورة"),
  returnQtyExceeded: () =>
    new AppError(409, "RETURN_QTY_EXCEEDED", "كمية المرتجع أكبر من الكمية المتاحة للإرجاع"),
  returnPhoneNotReturnable: () =>
    new AppError(409, "RETURN_PHONE_NOT_RETURNABLE", "الهاتف غير مباع حالياً أو تم إرجاعه من قبل"),
  returnPhoneNotInStock: () =>
    new AppError(409, "RETURN_PHONE_NOT_IN_STOCK", "الهاتف غير موجود في المخزون فلا يمكن إرجاعه للمورد"),
  returnLotShort: () =>
    new AppError(409, "RETURN_LOT_SHORT", "المتبقي في المخزون من هذه الفاتورة أقل من الكمية المطلوب إرجاعها"),
  returnTotalInvalid: () =>
    new AppError(400, "RETURN_TOTAL_INVALID", "إجمالي المرتجع غير صحيح"),
  returnNotFound: () =>
    new AppError(404, "RETURN_NOT_FOUND", "المرتجع غير موجود"),
  duplicateReturnItem: () =>
    new AppError(400, "DUPLICATE_RETURN_ITEM", "لا يمكن إضافة البند نفسه أكثر من مرة"),
  imageMissing: () => new AppError(400, "IMAGE_MISSING", "اختر صورة للمنتج"),
  imageInvalid: () =>
    new AppError(400, "IMAGE_INVALID", "نوع الصورة أو أبعادها غير صالحة"),
  imageTooLarge: () =>
    new AppError(413, "IMAGE_TOO_LARGE", "حجم الصورة أكبر من الحد المسموح"),
  // ── Task 001 Part B ──
  paidNowInvalid: () =>
    new AppError(400, "PAID_NOW_INVALID", "المبلغ المدفوع يجب أن يكون من صفر إلى إجمالي الفاتورة"),
  paidNowIndividual: () =>
    new AppError(400, "PAID_NOW_INDIVIDUAL", "فاتورة فرد: يجب أن يساوي المبلغ المدفوع الإجمالي"),
  purchasePaymentsExist: () =>
    new AppError(409, "PURCHASE_HAS_PAYMENTS", "الفاتورة له دفعات بعد الاستلام — لا يمكن إلغاؤها"),
  supplierDebtExceeded: () =>
    new AppError(400, "SUPPLIER_DEBT_EXCEEDED", "المبلغ أكبر من دين المورد المتبقي", undefined, "payAmount"),
  // ── Customer debts ──
  customerNotFound: () =>
    new AppError(404, "CUSTOMER_NOT_FOUND", "العميل غير موجود"),
  duplicateCustomer: () =>
    new AppError(409, "DUPLICATE_CUSTOMER", "يوجد عميل بنفس الاسم"),
  customerNoChange: () =>
    new AppError(400, "CUSTOMER_NO_CHANGE", "لم يتم تغيير بيانات العميل"),
  customerInactive: () =>
    new AppError(409, "CUSTOMER_INACTIVE", "العميل غير نشط"),
  customerOpeningExists: () =>
    new AppError(409, "CUSTOMER_OPENING_EXISTS", "تم تسجيل رصيد افتتاحي لهذا العميل من قبل"),
  customerOpeningInvalid: () =>
    new AppError(400, "CUSTOMER_OPENING_INVALID", "رصيد الافتتاح غير صحيح", undefined, "openingAmount"),
  customerDebtExceeded: () =>
    new AppError(400, "CUSTOMER_DEBT_EXCEEDED", "المبلغ أكبر من باقي العميل", undefined, "payAmount"),
  customerPaymentInvalid: () =>
    new AppError(400, "CUSTOMER_PAYMENT_INVALID", "مبلغ التحصيل غير صحيح", undefined, "amount"),
  customerHasDebt: (remaining: number) =>
    new AppError(
      409,
      "CUSTOMER_HAS_DEBT",
      `العميل عليه ${formatEGP(remaining)}. حصّل الدين الأول قبل الإيقاف.`,
      undefined,
      "is_active",
    ),
  customerPaymentPlanMismatch: () =>
    new AppError(409, "CUSTOMER_PAYMENT_PLAN_MISMATCH", "تغيّرت توزيعات التحصيل — أعد المحاولة"),
  customerCreditLimitExceeded: () =>
    new AppError(409, "CUSTOMER_CREDIT_LIMIT_EXCEEDED", "باقي العميل سيتجاوز حد الائتمان المسموح", undefined, "customer_id"),
  saleCreditRequiresCustomer: () =>
    new AppError(400, "SALE_CREDIT_REQUIRES_CUSTOMER", "البيع الآجل يحتاج اسم عميل", undefined, "customer_id"),
  saleVoided: () =>
    new AppError(409, "SALE_VOIDED", "فاتورة البيع ملغاة بالفعل"),
  saleHasPayments: () =>
    new AppError(409, "SALE_HAS_PAYMENTS", "الفاتورة لها تحصيلات بعد البيع — لا يمكن إلغاؤها"),
  saleHasReturns: () =>
    new AppError(409, "SALE_HAS_RETURNS", "الفاتورة لها مرتجع — لا يمكن إلغاؤها"),
  salePhoneNotVoidable: () =>
    new AppError(409, "SALE_PHONE_NOT_VOIDABLE", "أحد الهواتف مباع في فاتورة أحدث — لا يمكن إلغاء هذه الفاتورة"),
  // ── Task 004 staff auth (new routes only) ──
  userNotFound: () => new AppError(404, "USER_NOT_FOUND", "المستخدم غير موجود"),
  userInactive: () => new AppError(403, "USER_INACTIVE", "المستخدم معطل"),
  duplicateUser: () => new AppError(409, "DUPLICATE_USER", "اسم المستخدم مستخدم من قبل"),
  ownerNotStaff: () =>
    new AppError(403, "OWNER_NOT_STAFF", "المالك لا يدخل ولا يُدار كموظف"),
  ownerNotFound: () =>
    new AppError(409, "OWNER_USER_MISSING", "لم يتم تجهيز هوية المالك بعد"),
  badPin: (remaining?: number) =>
    new AppError(
      401,
      "BAD_PIN",
      "PIN غير صحيح",
      remaining === undefined ? undefined : { attempts_remaining: remaining },
    ),
  badPairingCode: () => new AppError(400, "BAD_PAIRING_CODE", "كود الربط غير صحيح"),
  pairingCodeExpired: () =>
    new AppError(400, "PAIRING_CODE_EXPIRED", "انتهت صلاحية كود الربط"),
  deviceNotFound: () => new AppError(404, "DEVICE_NOT_FOUND", "الجهاز غير موجود"),
  currentDevice: () =>
    new AppError(
      409,
      "DEVICE_CURRENT",
      "لا يمكن إلغاء الجهاز الحالي؛ استخدم جهازًا آخر لإلغائه",
    ),
  deviceTokenInvalid: () =>
    new AppError(401, "DEVICE_TOKEN_INVALID", "الجهاز غير مؤهل أو token الجهاز غير صحيح"),
  deviceRevoked: () => new AppError(401, "DEVICE_REVOKED", "تم إلغاء ربط هذا الجهاز"),
  sessionInvalid: () => new AppError(401, "SESSION_INVALID", "الجلسة غير صالحة"),
  sessionExpired: () => new AppError(401, "SESSION_EXPIRED", "انتهت صلاحية الجلسة"),
  sessionLocked: () => new AppError(423, "SESSION_LOCKED", "الجلسة مقفلة. افتحها بـ PIN"),
  unknownPermission: (permission: string) =>
    new AppError(
      400,
      "UNKNOWN_PERMISSION",
      `اسم صلاحية غير معروف: ${permission}`,
      undefined,
      "permissions",
    ),
  ownerOnlyPermission: (permission: string) =>
    new AppError(
      400,
      "OWNER_ONLY_PERMISSION",
      `هذه الصلاحية للمالك وحده: ${permission}`,
      undefined,
      "permissions",
    ),
  backupNotFound: () =>
    new AppError(404, "BACKUP_NOT_FOUND", "النسخة الاحتياطية غير موجودة"),
  backupInvalidId: () =>
    new AppError(400, "BACKUP_INVALID_ID", "اسم النسخة الاحتياطية غير صحيح"),
  backupRestoreFailed: () =>
    new AppError(500, "BACKUP_RESTORE_FAILED", "تعذر استرجاع النسخة الاحتياطية"),
  restoreInProgress: () =>
    new AppError(
      503,
      "RESTORE_IN_PROGRESS",
      "جارٍ استرجاع النسخة، حاول بعد لحظات",
    ),
  backupFailed: () =>
    new AppError(500, "BACKUP_FAILED", "تعذر إنشاء النسخة الاحتياطية"),
  backupCorrupt: () =>
    new AppError(400, "BACKUP_CORRUPT", "النسخة المختارة تالفة أو غير صالحة للاسترجاع"),
  backupAccessDenied: () =>
    new AppError(403, "BACKUP_ACCESS_DENIED", "لا تملك صلاحية قراءة ملف النسخة الاحتياطية"),
  backupCantOpen: () =>
    new AppError(400, "BACKUP_CANT_OPEN", "تعذر فتح ملف النسخة الاحتياطية"),
  backupNotDatabase: () =>
    new AppError(400, "BACKUP_NOT_DATABASE", "الملف المختار ليس قاعدة بيانات صالحة"),
  backupIncomplete: () =>
    new AppError(400, "BACKUP_INCOMPLETE", "النسخة ناقصة أو غير مكتملة"),
  backupProgramMigrations: () =>
    new AppError(
      500,
      "BACKUP_PROGRAM_MIGRATIONS",
      "تعذر التحقق من هجرات البرنامج؛ أعد تشغيل التطبيق",
    ),
  backupNewerMigration: (backup: string, program: string) =>
    new AppError(
      400,
      "BACKUP_NEWER_MIGRATION",
      `النسخة أحدث من البرنامج (${backup || "غير معروف"} > ${program || "لا توجد هجرات"})؛ حدّث البرنامج قبل الاسترجاع`,
    ),
  importFileMissing: () =>
    new AppError(400, "IMPORT_FILE_MISSING", "اختر ملف Excel أو CSV أولًا"),
  importFileTooLarge: () =>
    new AppError(413, "IMPORT_FILE_TOO_LARGE", "الملف أكبر من 10 ميجابايت"),
  importTemplateInvalid: (message: string) =>
    new AppError(400, "IMPORT_TEMPLATE_INVALID", message),
  importNotFound: () =>
    new AppError(404, "IMPORT_BATCH_NOT_FOUND", "دفعة الاستيراد غير موجودة"),
  importTokenInvalid: () =>
    new AppError(400, "IMPORT_TOKEN_INVALID", "انتهت صلاحية المعاينة؛ أعد رفع الملف"),
  importStale: () =>
    new AppError(
      409,
      "IMPORT_STALE",
      "تغيّر الملف أو بيانات المحل بعد المعاينة؛ أعد المعاينة قبل التنفيذ",
    ),
  importNoValidRows: () =>
    new AppError(400, "IMPORT_NO_VALID_ROWS", "لا توجد صفوف صالحة للتنفيذ"),
  importHasErrors: () =>
    new AppError(
      400,
      "IMPORT_HAS_ERRORS",
      "المعاينة فيها أخطاء؛ نزّل ملف الأخطاء وصحّح الملف ثم أعد المعاينة",
    ),
  importCancelBlocked: (products: string[]) =>
    new AppError(
      409,
      "IMPORT_CANCEL_BLOCKED",
      `لا يمكن إلغاء الدفعة؛ توجد حركة لاحقة على: ${products.join("، ")}`,
      { products },
    ),
  importAlreadyCancelled: () =>
    new AppError(409, "IMPORT_ALREADY_CANCELLED", "هذه الدفعة ملغاة بالفعل"),
};
