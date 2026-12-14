# مهمة: صفحة المشتريات كاملة على الموبايل (3 مراحل، تقف بعد كل مرحلة)

ميزة جديدة مصرّح بها صراحةً من المالك. الدفعة ج (باقي الشاشات) مؤجلة لحد ما أقولك.

## قواعد ثابتة
- اقرأ قبل أي كتابة: `AGENTS.md` الجذر، `apps/mobile/AGENTS.md`، `docs/design/MOBILE_DESIGN.md`.
- ممنوع تشغيل التطبيق أو `pnpm dev`. ممنوع تعديل `apps/server` أو `apps/desktop` أو `packages/shared` أو قاعدة البيانات أو منطق المال/المخزون/الصلاحيات. لا dependencies جديدة (اسأل لو احتجت). لا commit/push.
- المبالغ أعداد صحيحة بالقروش، وتتعرض عبر `moneyLabel`/`formatEGP` فقط. الإدخال بالجنيه ثم `egpToPiasters` قبل الإرسال. لو رجعت `null` امنع الحفظ وأظهر خطأ على الحقل (لا تستخدم `?? -1` زي الديسك توب).
- لا `textAlign: "right"` ولا `"left"` (فيه تست بيمنع). `apps/mobile/AGENTS.md` يغلب `MOBILE_DESIGN.md` في النقطة دي.
- **دروس من أخطاء سابقة:** لا spread لكائن فيه `key`. كل lookup (حالة/نبرة/نوع/طريقة دفع) له fallback آمن. أي منطق عرض (حالة السداد، تسميات النوع، الألوان) في دوال خالصة `.ts` مختبرة في `apps/mobile/tests`.
- بعد كل مرحلة: `pnpm lint && pnpm typecheck && pnpm test` بنتائج فعلية، ثم قف وانتظر موافقتي.
- مرحلة الاستكشاف (المرحلة 0) اتعملت. لا تعيدها، لكن اقرأ الملف قبل ما تعتمد على أي حقيقة تحت لو هتبني عليها.

## حقائق مؤكدة من كود السيرفر (التزم بيها)
1. **`GET /purchases/:id` ما بيرجعش حقول السداد.** بيرجع الفاتورة (`number, kind, supplier_id, supplier_name, invoice_date, subtotal, tax_rate_bp, tax, total, notes, status, is_individual`) و`items` فقط. ما فيهوش `paid/returned/remaining/payment_status` ولا بيانات البائع. حقول السداد موجودة في **صف القائمة** (`GET /purchases` و`GET /individual-purchases`: `paid, returned, remaining, payment_status`).
   - التفاصيل تاخد الصف من القائمة كـ `initialRow`. لو فُتحت من غير صف (بعد حفظ فاتورة أو مرتجع)، اجلب `GET /purchases?search=<number>&page_size=5` وطابق بالـ `id`. لو ما لقيتش، اعرض الإجمالي بس وأخفِ قسم السداد (لا تحسب الباقي بنفسك).
2. **`remaining` يتأثر بالمرتجع بـ `debt_reduction` فقط.** المرتجع النقدي بيخفض `returned` ومش بيخفض `remaining`. اعرض الاتنين بتسميات واضحة ("مرتجع" و"الباقي على المحل").
3. **البحث:**
   - الفواتير: لو النص كله أرقام فالبحث برقم الفاتورة فقط، وغير كده باسم المورد أو اسم البائع الفرد. الحد 40 حرف.
   - الأفراد: الاسم/التليفون/الرقم القومي/IMEI بـ LIKE خام. الحد **60** حرف. حوّل الأرقام العربية للاتينية قبل الإرسال.
   - المرتجعات: **برقم المرتجع فقط**؛ أي نص غير رقمي بيرجع صفر نتائج. الـ placeholder "رقم المرتجع".
4. **`GET /purchases/summary`** بيرجع: `month_purchases, month_invoice_count, month_returns, payable, overdue_count, overdue_amount`. استخدم دي بس.
5. **قائمة الأفراد** بتفضّل `seller_name, seller_phone, national_id_masked, devices` (نص بأسماء الأجهزة) مع حقول السداد.
6. **`GET /individual-purchases/:id` بيرجع الرقم القومي كامل وبيكتب سطر audit في كل استدعاء.** اقنّعه في العرض (آخر 4 أرقام بس، بنفس شكل `national_id_masked`)، ولا تطبعه ولا تسجله، واستدعيه فقط لما المستخدم يفتح فاتورة فرد ومعاه `tab.purchases.individual`. لو مفيش صلاحية اعرض "فرد · الاسم" من صف القائمة بدون بيانات حساسة.
7. **الإنشاء (`POST /purchases`):**
   - `request_id` عند إعادة إرسال نفس المفتاح بيرجع الفاتورة القديمة **كما هي ويتجاهل أي تعديل في الفورم**. فبعد أي نجاح قارن `saved.total` وعدد `saved.items` بالمتوقع من الفورم. لو اختلفوا اعرض تنبيه واضح: "الفاتورة اتحفظت من المحاولة السابقة بقيم مختلفة، راجعها" بدل ما تقول تم. وكود `DUPLICATE_PURCHASE_REQUEST` (409) تتعامل معاه كأن الفاتورة موجودة.
   - `seller` فقط مع `kind: "phones"`، ولا يتبعت معاه `supplier_id` ولا `new_supplier`. بدون seller لازم supplier_id أو new_supplier.
   - الفرد: `paid_now` لازم = الإجمالي. المورد: `0..total`. الباقي بيبقى دين.
   - `payments` اختيارية. الحساب الافتراضي لو مبعتش درج المحل. الخزنة الرئيسية للمالك فقط (`allowMainSafe`).
   - الحد الأدنى للبيع لازم ≤ سعر البيع (خطأ `MIN_PRICE_ABOVE_SALE` على `items.N.phone.minSalePrice`). IMEI المكرر `DUPLICATE_IMEI` على `items.N.phone.imei`. اربط الخطأ بالسطر رقم N وليس بالفورم كله.
   - لو فيه تحذير `warning` من السحب من درج منخفض (`DRAWER_LOW`) في الاستجابة، التزم بقاعدة المهمة (غير المالك فقط، غير حاجب).
8. **التعديل (`PATCH /purchases/:id`)**: الجسم `{supplier_id?, notes?, reason}` strict. الفرد: ممنوع تبعت `supplier_id` (409). لو مفيش تغيير السيرفر بيرفض بـ `purchaseNoChange`؛ اعرض رسالته. لا تبعت حقول ما اتغيّرتش. **تحقق من `optionalText` في shared**: لو النص الفاضي بيتحوّل لـ undefined فمعنى كده إن الملاحظات مش بتتمسح، فامنع زرار "مسح الملاحظات" واكتب ده في التقرير.
9. **المرتجع (`GET /purchases/:id/returnable` ثم `POST /purchase-returns`)**:
   - الرد: `{ invoice:{id,number,status,tax_rate_bp,supplier_id,total}, items:[{id, product_id, phone_id, qty, unit_cost, line_total, product_name, phone_brand, phone_model, imei, phone_status, returned_qty, lot_remaining, returnable_qty}] }`.
   - الكمية المتاحة هي `returnable_qty` فقط (الهاتف 1 ولو `phone_status = in_stock`، والمنتج الأقل بين المتبقي ورصيد الدفعة `lot_remaining`). الصف اللي `returnable_qty = 0` يظهر معطل مع سبب ("الهاتف مش في المخزون" / "الكمية اتباعت").
   - المبلغ بيتخصم من الباقي على المحل أولًا، والزيادة نقدًا تدخل **درج المحل** (بدون اختيار طريقة دفع). اكتب ده في شاشة التأكيد. لا تحسب التقسيم بنفسك. المعاينة الوحيدة المسموحة: مجموع `qty × unit_cost` عبر `computeInvoiceTotals` بـ `invoice.tax_rate_bp`، بعنوان "تقدير".
   - البيانات: `{purchase_invoice_id, return_date (YYYY-MM-DD), reason?, items:[{purchase_item_id, qty}], request_id}`. ممنوع تكرار نفس الصنف.
   - رد المرتجع: `number, return_date, total_refund, debt_reduction, reason, invoice_number, supplier_name, items[...]`. القائمة فيها كمان `cash_refund`.
10. **المرفقات:** `GET /purchases/:id/attachments` يرجع `{id, invoice_id, original_name, mime, size, created_at}`. الرفع multipart بحقل `file` لكل طلب. الحذف `DELETE` بجسم `{reason}` (3..300 حرف). تأكد إن `apiRequest` في الموبايل بيدعم جسم مع DELETE، وإلا اسأل قبل ما تعدّل `api.ts` بشكل غير إضافي.
11. **الصلاحيات:** نفس ما في تقرير المرحلة 0. مخاطرة معروفة: `GET /accounts/payment-methods` مربوط بـ `action.sale.create`. لو رجع 403 أو أي فشل في تحميل طرق الدفع، **لا توقف الفورم**: ابعت `paid_now` بدون `payments` (السيرفر بيدفع من درج المحل افتراضيًا) واعرض سطر "الدفع من درج المحل". **قبل ما تعتمد على ده**، اقرأ `paymentsSchema` في shared و`postCash` في `paymentsService.ts` وتأكد إن `payments` الغائبة مقبولة فعلًا. لو مش مقبولة قف وبلّغني.
12. **الضريبة:** استخدم `computeInvoiceTotals(lineTotals, 0, {enabled, rateBp})` من shared مع إعدادات `GET /settings` (`tax_enabled`, `tax_rate_bp`). الديسك توب بيحسبها بمعادلة محلية مختلفة في التقريب؛ السيرفر هو المرجع. اعرض الإجمالي بعنوان "الإجمالي المتوقع". لو الإعدادات رفضت (403) اعرض مجموع الأصناف فقط + "الضريبة (إن وُجدت) تُحسب عند الحفظ".

## المرحلة 1 — القائمة والتفاصيل (قراءة فقط) + التنقل
**ملفات جديدة** في `apps/mobile/src/purchases/`: `logic.ts` (خالص)، `PurchasesHome.tsx`، `PurchasesList.tsx`، `PurchaseDetails.tsx`، `IndividualPurchasesList.tsx` (+ تفاصيل الفرد)، `PurchaseReturnsList.tsx` (+ تفاصيل المرتجع)، `intent.ts`. أضف دوال `lib/api.ts` (أنواع + `listPurchases/getPurchase/getPurchaseSummary/listIndividualPurchases/getIndividualPurchase/listPurchaseReturns/getPurchaseReturn`) بنفس نمط الملف، من غير تغيير الموجود.

**التنقل:**
- `screens.ts`: شيل `placeholder: true` من `purchases`. `AppShell.tsx`: سجّل `PurchasesHome` مكان الـ Placeholder.
- `quickActions.ts`: `new-purchase` يبقى `available: true`.
- `purchases/intent.ts` بنمط `sales/intent.ts` و`repairs/intent.ts` الموجودين (`requestAddPurchase / consumeAddPurchase / onAddPurchaseRequest`)، منفصل عن المخزون. اعرف إزاي `TabBar`/`AppShell` بينادوا intent المبيعات واعمل نفس الشيء للمشتريات. حدّث اختبارات `quickActions` والـ intent.

**الشاشات:**
- `PurchasesHome`: شريط مقسّم على نمط `InventoryHome`: "الفواتير" (لمن معه `page.purchases`)، "الأفراد" (`tab.purchases.individual`)، "المرتجعات" (`tab.purchases.returns`). **تأكد من أسماء الصلاحيتين في `packages/shared/src/permissions.ts` ومن `lib/permissions.ts`**. لو تاب واحد بس لا تعرض الشريط. يتعامل مع `consumeAddPurchase` عند الفتح والاستماع، ويفتح الفورم لمن معه `action.purchase.create` (الفورم نفسه مرحلة 2: في المرحلة 1 اعرض EmptyState "قريبًا" ولا تبني فورم).
- `PurchasesList` بالهيكل في قسم 3 من الدليل: `ScreenHeader` (أيقونة truck + "المشتريات")، `SearchBar` (40 حرف)، فلاتر متعددة في `BottomSheet` + `ActiveTags` (النوع منتجات/هواتف، حالة السداد، المورد (اختيار من `GET /suppliers`، يُخفى الفلتر لو فشل التحميل)، من/إلى تاريخ)، `SummaryStrip` (مشتريات الشهر، المستحق للموردين، المتأخر — يُخفى بصمت عند 403)، `ListCount`، صفوف مسطّحة `PurchaseRow` على نمط `InventoryRow`: رقم الفاتورة (LTR) + التاريخ، المورد أو "فرد · الاسم"، شارة النوع، الإجمالي، الباقي بلون الدين لو > 0، `StatusChip` لحالة السداد، شارة "عليها مرتجع" لو `returned > 0`. الملغية (`status = "void"`): شارة "ملغية" ورمادي. `usePagedList`. فراغ يفرّق بين "لا توجد مشتريات" و"لا نتائج".
- `PurchaseDetails` (قسم 11 + `useHideTabBar(true)` + `AppBar`): الإجمالي والحالة في الأول بحجم أكبر، ثم بيانات الفاتورة (التاريخ، المورد أو الفرد، الملاحظات)، الأصناف صفوف مسطّحة (الاسم أو `phone_brand phone_model`، IMEI بـ LTR، الكمية × التكلفة = الإجمالي)، والسداد (المدفوع، المرتجع، الباقي — حسب الحقيقة 1). الضريبة تظهر فقط لو `tax > 0`. بدون أزرار إجراء في المرحلة دي.
- تاب الأفراد والمرتجعات: صفوف مسطّحة وتفاصيل بسيطة (المرتجع: الرقم، التاريخ، رقم الفاتورة الأصلية والمورد، الأصناف، `total_refund` و`debt_reduction` و`cash_refund`، السبب).

**`logic.ts` (اختبارات في `apps/mobile/tests`):** تسمية النوع والحالة وحالة السداد (مع fallback لقيمة غير معروفة: نص عام + نبرة محايدة، لا `undefined`)، بناء استعلام القائمة من الفلاتر (تطبيع الأرقام العربية، تقصير 40/60، حذف الفلاتر الفاضية)، تسمية المورد/الفرد، تقنيع الرقم القومي (آخر 4 فقط، ويتعامل مع null وطول أقل من 4)، دمج صف القائمة مع التفاصيل (حقيقة 1)، شكل الملخص مع حقول ناقصة.

**المخاطر التشغيلية اللي ما بتغطيها الاختبارات:** اذكرها بالاسم في التقرير (شكل الاستجابة الفعلي وحقوله الاختيارية، سلوك `BottomSheet` والكيبورد، عرض 360 والتابلت، ترتيب الـ hooks في `PurchasesHome` عند تغيّر الصلاحيات).

ثم lint/typecheck/test + تقرير + قف.

## المرحلة 2 — فاتورة شراء جديدة
`PurchaseFormScreen.tsx` + `purchaseForm.ts` (خالص: validation + بناء payload + request_id) بنفس نمط `PhoneFormScreen`/`ProductFormScreen` وقسم 10. زرار حفظ ثابت، سؤال قبل الرجوع بتغييرات غير محفوظة، `AppBar` + `useHideTabBar(true)`. لمن معه `action.purchase.create` فقط.

- **النوع:** منتجات/هواتف (segmented). **المصدر:** مورد/فرد (الفرد لمن معه `tab.purchases.individual`؛ اختيار الفرد يثبّت النوع هواتف مستعملة).
- **التاريخ:** `cairoDate` افتراضيًا (ابحث عنها في shared)، `YYYY-MM-DD`.
- **المورد:** اختيار من `GET /suppliers` أو مورد جديد (الاسم مطلوب، التليفون اختياري) → `new_supplier` ولا يتبعت `supplier_id` معه.
- **الفرد:** الاسم ≥ 2، التليفون بعد تطبيع الأرقام (7–20، نفس `normalizeEgPhone` بتاع الديسك توب أو مقابله الموجود)، الرقم القومي `^[23]\d{13}$`. lookup اختياري `GET /individual-purchases/lookup?phone=` مرة عند اكتمال التليفون (debounce)، فشله لا يمنع الحفظ ويملأ الاسم والرقم فقط لو الحقول فاضية. لا تطبع ولا تسجل بيانات البائع في أي log ولا تخزنها في AsyncStorage.
- **أصناف المنتجات:** بحث `GET /products` بالاسم/SKU/الباركود + مسح باركود مرة واحدة عبر `BarcodeScannerModal` (`normalizeCode`, `shouldAcceptBarcodeScan`). كمية صحيحة موجبة، تكلفة بالجنيه > 0. نفس المنتج مرتين: زوّد الكمية (زي الديسك توب). منتج جديد `new_product`: الاسم، النوع (`accessory`/`spare_part`)، التصنيف (من `GET /categories`، اختياري)، سعر البيع (قد يكون 0)، الباركود/SKU اختياري، `min_qty`.
- **أصناف الهواتف** (طابق `itemsReady` و`PhoneLines` في `PurchasesPage.tsx` بالظبط): brand وmodel مطلوبين، IMEI1 (14–15 رقم + `isValidImei`)، IMEI2 اختياري، serial، storage، color، التكلفة > 0، condition (new/used؛ الفرد used دايمًا). **للمستعمل: `condition_notes` مطلوبة** (الديسك توب بيفرضها)، والحد الأدنى للبيع > 0 و≤ سعر البيع. منع IMEI مكرر داخل الفاتورة. صور اختيارية (حدود الديسك توب: 5 صور، 5MB، jpeg/png/webp). أعد استخدام `phoneForm.ts` و`scanConfirm`؛ لو لزم استخراج جزء مشترك اعمله بدون كسر اختبارات الهاتف الحالية.
- **الدفع:** `paid_now` الافتراضي = الإجمالي. المورد يقدر يكتب أقل أو صفر (والباقي دين)؛ الفرد = الإجمالي ومقفول. طرق الدفع من `api.getPaymentMethods("shop")` بنفس منطق/مكوّن الدفع في المبيعات (`sales/checkout.ts`, `SaleCheckout.tsx`, `PaymentMethodCard`) من غير اختراع جديد، ومجموع `payments` = `paid_now`. الخزنة الرئيسية للمالك فقط. لو التحميل فشل طبّق الحقيقة 11.
- **ملاحظات** (≤ 1000) و**مرفقات** صور فقط (10MB للملف) بعد الحفظ.
- **request_id:** يتولّد مرة عند فتح الفورم ويتثبّت طول الجلسة (ref/state). إعادة المحاولة بعد خطأ شبكة تبعت نفس القيمة. قيمة جديدة فقط بعد نجاح الحفظ أو فتح فورم جديد. اتبع نمط `makeIdempotencyKey` في `sales/checkout.ts`. لا retry تلقائي: إعادة المحاولة بضغطة المستخدم، وامنع الضغط المزدوج. بعد النجاح طبّق مقارنة الحقيقة 7.
- **بعد النجاح:** ارفع المرفقات (`POST /purchases/:id/attachments`، حقل `file`، ملف لكل طلب) وصور الهواتف (`POST /phones/:phoneId/images` عبر `apiUploadMany`، وطابق الهاتف بالـ IMEI من `saved.items` زي الديسك توب). أي فشل رفع = الفاتورة اتحفظت؛ اعرض تنبيهًا داخل الشاشة (`ErrorBanner`، بدون `Alert`) بأسماء الملفات اللي ما اترفعتش. بعدها ارجع للقائمة وضع رقم الفاتورة في البحث أو افتحها. تنبيه `DRAWER_LOW` حسب الحقيقة 7.
- **الأخطاء:** `VALIDATION` على الحقل من `fields[].path` (للأصناف اربط بالسطر N)، `DUPLICATE_IMEI` على حقل IMEI للسطر، وغيره `ErrorBanner` عبر `auth.handleError(e)`.

**اختبارات `purchaseForm.ts`:** payload لكل حالة (منتجات، منتج جديد، هاتف من مورد، هاتف من فرد)، `supplier_id` مقابل `new_supplier` مقابل `seller` (ولا يجتمعوا)، `paid_now` للمورد والفرد، مجموع `payments` = `paid_now`، تحويل الجنيه والأرقام العربية و`null` من `egpToPiasters`، الرقم القومي والتليفون، Luhn والتكرار داخل الفاتورة، شروط المستعمل (ملاحظات + حد أدنى)، ثبات `request_id` بين محاولتين وتغيره بعد النجاح، مقارنة الحفظ بالمتوقع (الحقيقة 7)، حالة فشل تحميل طرق الدفع.

**المخاطر التشغيلية اللي ما بتغطيها الاختبارات:** اذكرها بالاسم في التقرير (الكيبورد والـ `BottomSheet`، `ImagePicker` وصلاحية الكاميرا/الصور، رفع multipart عند انقطاع الشبكة، أشكال استجابة السيرفر الفعلية، 403 على `payment-methods`/`suppliers`/`categories`/`settings`).

ثم lint/typecheck/test + تقرير + قف.

## المرحلة 3 — تعديل، مرتجع، مرفقات (داخل `PurchaseDetails`)
- **تعديل** (`action.purchase.edit`، والفاتورة `posted` فقط): `BottomSheet` بالمورد (مخفي للفرد) والملاحظات وسبب إلزامي ≥ 3 أحرف → `PATCH`. اكتب بوضوح إن الكميات والأسعار لا تتغير. طبّق الحقيقة 8. بعد النجاح حدّث التفاصيل والقائمة.
- **مرتجع للمورد** (`action.purchase.return`، `posted` فقط): شاشة/Sheet من `GET /purchases/:id/returnable`، اختيار أصناف وكميات (الهاتف 1، السقف `returnable_qty`)، تاريخ المرتجع (اليوم افتراضيًا)، سبب اختياري (≤ 300)، معاينة "تقدير" حسب الحقيقة 9، تأكيد قبل التنفيذ بزرار أحمر منفصل في قسم الإجراءات، `request_id` ثابت. بعد النجاح حدّث التفاصيل (وجلب صف القائمة من جديد) والقائمة.
- **المرفقات:** قائمة + رفع صورة (`action.purchase.attachment`، 10MB) + حذف بسبب إلزامي ≥ 3 أحرف. لو فيه نمط موجود في الموبايل لعرض صور محمية بالـ headers (صور المنتج/الهاتف) استعمله لمعاينة المرفق؛ غير كده العرض خارج النطاق ولا تضيف dependency.
- **خارج النطاق:** إلغاء الفاتورة (void). سجّله توصية فقط.
- **اختبارات:** بناء payload التعديل (حقول متغيّرة فقط، الفرد بدون `supplier_id`، السبب ≥ 3)، بناء payload المرتجع وحدود الكمية (`returnable_qty`، الهاتف 1، منع التكرار)، شروط سبب الحذف، ثبات `request_id` للمرتجع.

## التسليم بعد كل مرحلة
الملفات اللي اتغيرت وليه، نتائج `lint/typecheck/test` الفعلية، المخاطر التشغيلية بالاسم، قرار أو مخاطرة محتاجة مني، وسطر لكل شاشة: مطابقة للدليل أو لا (وليه). لو في غموض اسأل سؤال واحد بس. لا تكتب "اتجرب على الإيموليتور" إلا لو حصل فعلًا.
