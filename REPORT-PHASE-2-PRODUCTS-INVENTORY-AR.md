# تقرير Phase 2 — Products & Inventory

التاريخ: 2026-11-18

## 1. الوظائف التي أصبحت تعمل فعليًا

تم تنفيذ وحدة Products & Inventory من REST API إلى SQLite ثم واجهة React:

- التصنيفات:
  - عرض وبحث التصنيفات.
  - إضافة وتعديل الاسم.
  - عرض عدد المنتجات المرتبطة.
  - حذف التصنيف غير المرتبط.
  - منع حذف التصنيف المرتبط بمنتجات.
  - تعطيل التصنيف المرتبط بدل حذفه.
- المنتجات:
  - إضافة وتعديل المنتجات.
  - الاسم، النوع، التصنيف، SKU، barcode، التكلفة، سعر البيع، والحد الأدنى.
  - بحث بالاسم أو SKU أو barcode.
  - تصفية حسب التصنيف.
  - Pagination من الخادم.
  - عرض الرصيد الحالي والحالة.
  - تعطيل المنتج بدل الحذف.
  - منع التعطيل إذا كان مرتبطًا بحركات مخزون أو بقطع إصلاح.
- الهواتف:
  - تسجيل هاتف جديد أو مستعمل.
  - التحقق من IMEI بخوارزمية Luhn.
  - UNIQUE حقيقي من SQLite يمنع التكرار.
  - اختبار طلبين متزامنين لنفس IMEI: واحد ينجح والثاني يُرفض.
  - عرض بيانات الهاتف وحالته وIMEI.
- المخزون:
  - عرض رصيد المنتج من SUM(stock_movements.qty_change).
  - عرض حركات المخزون مع pagination.
  - البحث بالمنتج وتصفية الحركات حسب المنتج.
  - عرض نوع الحركة والمرجع والتاريخ والتغير.
  - لا يوجد endpoint لتعديل الرصيد مباشرة.
  - لا يوجد مسار مخزون افتتاحي أو تسوية؛ لأن المواصفات الحالية لا تعتمد مسارًا لذلك.
- الأمان:
  - تعديل التكلفة أو سعر البيع يتطلب owner token.
  - تغييرات الأسعار تُكتب في audit_log داخل نفس transaction مع التغيير.

## 2. الملفات الجديدة والمعدلة

### ملفات جديدة

- apps/server/src/repositories/inventoryRepository.ts
- apps/server/src/services/inventoryService.ts
- apps/server/src/routes/inventoryRoutes.ts
- apps/server/tests/inventory.test.ts
- apps/desktop/src/renderer/src/pages/InventoryPage.tsx
- REPORT-PHASE-2-PRODUCTS-INVENTORY-AR.md

### ملفات معدلة

- apps/server/src/app.ts
- apps/server/src/errors.ts
- packages/shared/src/schemas.ts
- apps/desktop/src/renderer/src/App.tsx
- apps/desktop/src/renderer/src/components/ui.tsx

لم تتغير migrations أو docs/schema.sql؛ الجداول الحالية والقيود الحالية كانت كافية. لم تُضف Dependencies.

## 3. API Endpoints الجديدة

### التصنيفات

- GET /api/v1/categories?search=
- POST /api/v1/categories
- PATCH /api/v1/categories/:id
- DELETE /api/v1/categories/:id
- POST /api/v1/categories/:id/deactivate

### المنتجات

- GET /api/v1/products?page=&page_size=&search=&category_id=&type=&active=
- POST /api/v1/products
- PATCH /api/v1/products/:id
- POST /api/v1/products/:id/deactivate

### الهواتف

- GET /api/v1/phones?page=&page_size=&search=&status=&condition=
- POST /api/v1/phones
- PATCH /api/v1/phones/:id

### المخزون

- GET /api/v1/inventory/movements?page=&page_size=&product_id=

Routes بسيطة، ولا تحتوي SQL. SQL محصور في Repository، ومنطق الأعمال في inventoryService.

## 4. قاعدة البيانات والمعاملات

لم تُضف Migration لأن:

- categories.name يملك UNIQUE.
- products يملك حقول المنتج والفهارس اللازمة.
- phones.imei يملك UNIQUE حقيقيًا.
- stock_movements موجود مع product_id وqty_change وreason ومرجع الحركة.
- repair_parts يوفر مرجعًا لاستخدام المنتج في الصيانة.

كل عمليات الإنشاء والتعديل التي تنفذ كتابة تستخدم transaction. عمليات تعديل الأسعار تكتب audit_log داخل نفس transaction. لا يتم تعديل products.qty من أي route؛ الرصيد المعروض محسوب من stock_movements.

لم تُضف حركة افتتاحية أو adjustment endpoint، لأن AGENTS.md والمواصفات الحالية لا تعتمدان مسارًا آمنًا لذلك. لذلك سيبقى رصيد المنتج صفرًا حتى تنفذ وحدة المشتريات أو يُعتمد مسار تسوية رسمي.

## 5. الاختبارات ونتائجها

تم تشغيل:

- pnpm lint: نجح.
- pnpm typecheck: نجح.
- pnpm test: نجح.
- shared: 5 اختبارات ناجحة.
- server: 18 اختبارًا ناجحًا في 3 ملفات.
- desktop: script الحالي يطبع no desktop tests yet.

اختبارات Phase 2 تغطي:

- إنشاء وعرض وتصفية المنتجات.
- Pagination.
- إنشاء التصنيف وعرض عدد المنتجات.
- منع حذف التصنيف المرتبط.
- استخدام stock_movements كمصدر لرصيد المنتج.
- عرض حركات المخزون.
- rollback عند تعارض SKU/barcode.
- رفض IMEI غير صحيح.
- قبول IMEI صحيح.
- منع تكرار IMEI تحت طلبين متزامنين.
- عزل SQLite باستخدام :memory:.

لا تستخدم الاختبارات قاعدة بيانات المحل الفعلية.

## 6. ما لم يتم اختباره

لم يتم اختبار:

- تشغيل Electron وBrowserWindow فعليًا.
- تفاعل المستخدم عبر GUI أو RTL بصريًا.
- رفع الصور أو تحويلها إلى WebP؛ لا توجد في المشروع آلية upload/resize حالية، ولم أضف Dependency أو تخزينًا غير معتمد.
- إدخال أرصدة عبر المشتريات، لأن المشتريات خارج نطاق Phase 2.
- منع الرصيد السالب أثناء حركة بيع/شراء، لأنه لا يوجد في هذه المرحلة endpoint يكتب stock_movements. لا يوجد مسار جانبي لتعديل الرصيد.
- اتصال Repair PC عبر LAN.
- الأداء على بيانات كبيرة أو اختبار Playwright.

## 7. الاعتمادات المتبقية

- تنفيذ المشتريات هو الاعتماد الطبيعي لإضافة أرصدة المنتجات والهواتف عبر stock movements.
- يلزم اعتماد مسار رسمي للرصيد الافتتاحي أو التسوية قبل بنائه.
- يلزم تنفيذ pipeline الصور حسب AGENTS.md قبل إضافة image upload.
- يلزم اختبار Electron وLAN على جهاز فعلي قبل اعتبار الوحدة جاهزة للتشغيل التجاري الكامل.
- لا تزال مهارات shop-frontend-rtl وshop-security وshop-testing غير متاحة في المسارات المذكورة في AGENTS.md.

## 8. خطوات تجربة الوحدة من داخل التطبيق

1. شغّل التطبيق عبر pnpm dev.
2. أكمل إعداد المالك إذا كان أول تشغيل.
3. افتح صفحة المخزون من القائمة اليمنى.
4. افتح التصنيفات وأضف تصنيفًا.
5. عد إلى المنتجات وأضف منتجًا وحدد التصنيف.
6. عند إدخال التكلفة أو سعر البيع، افتح صلاحية المالك من الحقل العلوي بكلمة سر المالك.
7. ابحث بالاسم أو الكود، واستخدم فلتر التصنيف.
8. افتح الهواتف وسجل هاتفًا جديدًا أو مستعملًا مع IMEI صحيح.
9. جرّب تسجيل نفس IMEI مرتين؛ الطلب الثاني يجب أن يُرفض.
10. افتح حركات المخزون؛ ستظهر الحركات الموجودة فقط. لن يُنشأ رصيد أو حركة افتتاحية من هذه الشاشة.

## 9. النطاق والقرارات

لم تبدأ Phase 3. لم تُنفذ المشتريات أو المبيعات أو المرتجعات أو الجرد أو الإصلاحات أو الخزائن أو الطباعة أو النسخ الاحتياطي.

لم تتغير قاعدة البيانات أو migrations أو مسارات البيانات أو Git state، ولم تُثبت Dependencies.
