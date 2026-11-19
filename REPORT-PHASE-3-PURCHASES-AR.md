# تقرير Phase 3 — Purchases

التاريخ: 2026-11-18

## 1. الوظائف المنفذة

تم تنفيذ وحدة المشتريات من الواجهة إلى REST API ثم Service وRepository وSQLite:

- قائمة فواتير المشتريات.
- البحث برقم الفاتورة.
- التصفية من وإلى تاريخ.
- Pagination من الخادم.
- عرض الإجمالي والحالة والمورد.
- فتح تفاصيل الفاتورة.
- إنشاء فاتورة منتجات متعددة الأصناف.
- اختيار المنتجات من بحث خادمي، دون تحميل كل المنتجات.
- تحديد الكمية وتكلفة الوحدة بالقروش.
- حساب subtotal وtax وtotal باستخدام integer piasters.
- دعم الضريبة من الإعدادات مع snapshot لـ tax_rate_bp.
- إضافة أو اختيار مورد وفق جدول suppliers الحالي.
- إنشاء فاتورة شراء هواتف متعددة.
- تسجيل IMEI مستقل لكل هاتف.
- منع IMEI المكرر بقيد SQLite وباختبارات التزامنية.
- إنشاء stock_movements للمنتجات مع ref_type وref_id.
- تحديث products.qty كقيمة cached داخل نفس transaction، مع بقاء SUM(stock_movements) مصدر العرض.
- إنشاء transaction مالية بخزينة المحل account code=shop واتجاه out.
- منع استخدام خزينة الإصلاحات.
- توليد رقم شراء من counters داخل transaction.
- idempotency عبر request_id لمنع إنشاء فاتورة ثانية للطلب نفسه.
- عدم وجود تعديل أو حذف للفواتير المعتمدة.
- Audit لحفظ الفاتورة، داخل transaction نفسها.
- منع الإرسال المتكرر في الواجهة أثناء الحفظ.
- واجهة عربية RTL للحفظ والقائمة والتفاصيل وحالات loading/empty/error.

## 2. الملفات الجديدة والمعدلة

### ملفات جديدة

- apps/server/src/repositories/purchasesRepository.ts
- apps/server/src/services/purchasesService.ts
- apps/server/src/routes/purchasesRoutes.ts
- apps/server/tests/purchases.test.ts
- apps/desktop/src/renderer/src/pages/PurchasesPage.tsx
- REPORT-PHASE-3-PURCHASES-AR.md

### ملفات معدلة

- apps/server/src/app.ts
- apps/server/src/errors.ts
- packages/shared/src/schemas.ts
- apps/desktop/src/renderer/src/App.tsx

لم تتغير migrations أو docs/schema.sql، ولم تُضف Dependencies.

## 3. API Endpoints

### الموردون

- GET /api/v1/suppliers?search=
- POST /api/v1/suppliers

هذه endpoints تخدم اختيار مورد وإضافة مورد بسيط، وليست دفتر حسابات أو ديون موردين.

### المشتريات

- GET /api/v1/purchases?page=&page_size=&search=&date_from=&date_to=
- GET /api/v1/purchases/:id
- POST /api/v1/purchases

POST المشتريات يتطلب owner token لأن العملية تحتوي تكلفة شراء وتؤثر على المخزون والخزينة.

## 4. طريقة تسجيل الشراء في المخزون والخزينة

### شراء المنتجات

داخل transaction واحدة:

1. التحقق من المنتج وأنه موجود ونشط.
2. حساب line totals والإجمالي.
3. إنشاء purchase_invoices.
4. إنشاء purchase_items.
5. إنشاء stock_movements لكل صنف:
   - qty_change موجب.
   - reason = purchase.
   - ref_type = purchase_invoice.
   - ref_id = invoice id.
   - unit_cost محفوظ.
6. زيادة products.qty كـ cached value.
7. إنشاء transactions:
   - account_id لحساب shop.
   - direction = out.
   - kind = purchase.
   - ref_type = purchase_invoice.
   - ref_id = invoice id.
8. إضافة audit_log.
9. إعادة تفاصيل الفاتورة.

### شراء الهواتف

داخل transaction نفسها:

1. إنشاء سجل phones لكل هاتف.
2. الاعتماد على UNIQUE phones.imei.
3. إنشاء purchase_items بكمية 1 وphone_id.
4. تحديث phones.purchase_item_id بعد إنشاء purchase_items.
5. يبقى الهاتف status=in_stock.

قاعدة مهمة: جدول stock_movements الحالي يملك product_id إلزاميًا ولا يملك phone_id. لذلك لا يمكن إنشاء stock movement مستقل للهاتف دون تغيير schema. لم أضف عمودًا أو مسارًا مخترعًا. في هذه المرحلة، تتبع شراء الهاتف يتم عبر phones وpurchase_items، بينما حركات stock_movements تطبق على المنتجات فقط وفق تصميم schema الحالي.

## 5. سلامة البيانات

- رقم الفاتورة يزداد داخل transaction؛ فشل العملية يعيد counter ولا يسبب gap.
- request_id يمنع إنشاء فاتورة ثانية عند إعادة نفس الطلب.
- قيود SQLite تمنع IMEI المكرر.
- الكمية وتكلفة الوحدة موجبتان وصحيحتان.
- كل totals أعداد صحيحة بالقروش.
- فشل أي خطوة يعيد invoice/items/phones/stock/transaction/counter بالكامل.
- الفاتورة المعتمدة immutable؛ لا توجد endpoints تعديل أو حذف.
- التعديل اللاحق يحتاج سياسة reversal مستقبلية، ولم يُنفذ ضمن هذه المرحلة.
- audit لحفظ المشتريات داخل نفس transaction.
- لا توجد عمليات شراء آجلة أو مديونية موردين.

## 6. الاختبارات ونتائجها

تم تشغيل:

- pnpm lint: نجح.
- pnpm typecheck: نجح.
- pnpm test: نجح.
- shared: 5 اختبارات ناجحة.
- server: 24 اختبارًا ناجحًا في 4 ملفات.
- desktop: script الحالي يطبع no desktop tests yet.

اختبارات المشتريات تغطي:

- فاتورة بصنف واحد ومتعددة الأصناف.
- الحساب الصحيح للإجمالي.
- إنشاء stock movements.
- زيادة products.qty.
- transaction خروج من خزينة المحل.
- شراء هاتف وربطه بعنصر الشراء.
- منع IMEI المكرر.
- rollback كامل عند فشل عنصر هاتف لاحق.
- rollback وعدم إنشاء فاتورة عند قيمة غير صحيحة.
- idempotency عبر request_id.
- عدم تكرار transaction.
- البحث والتصفية والت pagination.
- تفاصيل الفاتورة.
- قاعدة SQLite في الذاكرة فقط.

## 7. ما يمكن تجربته من الواجهة

1. شغّل التطبيق عبر pnpm dev.
2. أكمل إعداد المالك إن لزم.
3. افتح المشتريات من القائمة اليمنى.
4. أدخل كلمة سر المالك في بطاقة صلاحية الاعتماد.
5. اضغط فاتورة شراء جديدة.
6. اختر منتجات وقطع غيار أو هواتف.
7. في المنتجات، ابحث عن المنتج وأضفه ثم أدخل الكمية والتكلفة.
8. في الهواتف، أضف كل هاتف منفصلًا وأدخل IMEI والبيانات والتكلفة.
9. اختر موردًا أو فعّل مورد جديد وأدخل بياناته.
10. راجع الإجمالي.
11. اضغط اعتماد فاتورة الشراء مرة واحدة.
12. ارجع إلى صفحة المخزون:
    - المنتجات تظهر بالرصيد الجديد وحركة شراء.
    - الهواتف تظهر بحالة متاح وIMEI.
13. افتح قائمة المشتريات لعرض الفاتورة وتفاصيلها.

## 8. ما لم يتم اختباره

- تشغيل Electron وBrowserWindow فعليًا في هذه البيئة.
- اختبار GUI بصري وPlaywright.
- اتصال Repair PC عبر LAN.
- الطباعة.
- المرتجعات أو تعديل/عكس الفواتير.
- شراء فعلي على قاعدة بيانات المحل.
- stock movement للهواتف، لأنه غير مدعوم في schema الحالية.
- إضافة أرصدة افتتاحية أو تسويات؛ لا يوجد مسار معتمد لذلك.
- رفع صور المنتجات؛ لا توجد آلية الصور الحالية.
- اختبار أداء على حجم بيانات إنتاجي.

## 9. النواقص أو الاعتمادات

- يلزم اعتماد تصميم صريح لحركات الهواتف إذا كان المطلوب سجل stock_movements موحدًا للمنتجات والهواتف؛ التصميم الحالي لا يدعم phone_id.
- يلزم تنفيذ المشتريات أو التسوية الرسمية قبل وجود أرصدة افتتاحية.
- يلزم تنفيذ مرتجعات المشتريات لاحقًا مع reversal مالي ومخزني.
- يلزم اختبار Electron وLAN على جهاز Cashier فعلي قبل اعتماد الاستخدام التجاري.
- مهارات shop-frontend-rtl وshop-security وshop-testing المذكورة في AGENTS.md غير متاحة في المسارات الحالية.

## 10. حدود المرحلة

لم تُنفذ المبيعات أو المرتجعات أو الجرد أو الإصلاحات أو الحسابات أو الطباعة أو النسخ الاحتياطي. لم تبدأ Phase 4.

لم تتغير migrations أو قاعدة البيانات أو مسارات البيانات أو Git state، ولم تُثبت Dependencies.
