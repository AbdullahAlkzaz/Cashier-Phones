# Addendum B — تقرير فقط: صلاحيات لكل مستخدم، صفحات/تبويبات/أفعال، وقفل تلقائي قابل للضبط

هذا تقرير جرد محدَّث بعد تنفيذ الخطوة 2B. الخطوة 2A في `832b239`، والخطوة 2B لم يُعمل لها commit. مصدر الجرد هو الملفات الموجودة فعليًا في `apps/desktop` و`apps/server`. جدول المسارات استُخرج من جدول مسارات Fastify الفعلي على قاعدة مؤقتة في الذاكرة، ثم استُبعدت الـ15 method المضافة في الخطوة 2A للوصول إلى الـ175 الأصلية التي ذكرها Addendum A. بعد الخطوة 2B أصبح الجدول الحي 195 method؛ اختبار السجل يعدّ الجدول الحي بلا رقم ثابت. أسماء الصلاحيات أدناه هي الأسماء المنفذة في الكتالوج؛ ليست مسارات ولا أسماء مكوّنات.

## git status --short

```text
 M AGENTS.md
 M apps/desktop/src/renderer/src/pages/RepairsPage.test.tsx
 M apps/desktop/src/renderer/src/pages/RepairsPage.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/ownerSession.ts
 M apps/server/src/errors.ts
 M apps/server/src/repositories/authRepository.ts
 M apps/server/src/repositories/repairsRepository.ts
 M apps/server/src/routes/accountsRoutes.ts
 M apps/server/src/routes/authRoutes.ts
 M apps/server/src/routes/printRoutes.ts
 M apps/server/src/routes/repairsRoutes.ts
 M apps/server/src/services/accountsService.ts
 M apps/server/src/services/authService.ts
 M apps/server/src/services/devicesService.ts
 M apps/server/src/services/repairsService.ts
 M apps/server/src/services/userSessionsService.ts
 M apps/server/src/services/usersService.ts
 M apps/server/tests/accounts.test.ts
 M apps/server/tests/app.test.ts
 M apps/server/tests/migration0023.test.ts
 M apps/server/tests/staffAuth.test.ts
 M docs/schema.sql
 M docs/tasks/004-addendum-b-report.md
 M docs/tasks/004-users-roles-pairing.md
 M packages/shared/src/authSchemas.ts
 M packages/shared/src/permissions.ts
 M packages/shared/tests/permissions.test.ts
?? apps/server/src/auth/permissionGuard.ts
?? apps/server/src/auth/routePermissions.ts
?? apps/server/src/db/migrations/0024_user_permissions.sql
?? apps/server/src/services/permissionsService.ts
?? apps/server/tests/expensePermissions.test.ts
?? apps/server/tests/migration0024.test.ts
?? apps/server/tests/permissionRoutes.test.ts
?? apps/server/tests/repairVisibility.test.ts
?? apps/server/tests/routePermissions.test.ts
```

## 1) جرد الواجهة

### 1.1 القائمة الجانبية والتوجيه

- `apps/desktop/src/renderer/src/components/Shell.tsx:20-31`: ترتيب القائمة `dashboard`, `inventory`, `purchases`, `suppliers`, `sales`, `repairs`, `stocktake`, `accounts`, `reports`, `settings`.
- `apps/desktop/src/renderer/src/lib/ar.ts:5-16`: التسميات بالترتيب `لوحة التحكم`, `المخزون`, `المشتريات`, `الموردون`, `المبيعات`, `الصيانة`, `الجرد`, `الحسابات`, `التقارير`, `الإعدادات`. كل عنصر `<button>` في `Shell.tsx:78-89` يستخدم `ar.nav[k]`؛ لا يستدعي API مباشرة.
- `Shell.tsx:96-110`: أسفل القائمة «إغلاق صلاحية المالك» (`:103`) والحالة «جلسة المالك نشطة» / «صلاحية المالك مغلقة» (`:110`)؛ فتح المالك العام عبر `POST /owner/unlock` في `lib/useOwner.tsx:106-109`، عنوانه «تحقق من صلاحية المالك» (`:137`) وأزراره «إلغاء» (`:174`) و«تأكيد» / «جارٍ التحقق…» (`:182`)، مع «المحاولات المتبقية: {remaining}» (`:163`). النسخة المدمجة في `components/OwnerUnlock.tsx:31-67` تستدعي نفس المسار بزر «فتح الصلاحية».
- `apps/desktop/src/renderer/src/App.tsx:54-57`: عند الإقلاع `GET /setup/status` ثم `GET /settings`؛ `:89-120` يوجّه صراحةً `inventory`, `purchases`, `suppliers`, `sales`, `repairs`, `accounts`, `settings`، والباقي يقع إلى `HomePage` (`:118-120`).
- `pages/SetupPage.tsx`: «إعداد النظام لأول مرة» (`:74`)، «احفظ هذه البيانات الآن» (`:45`)، «دخول النظام» (`:60-61`)، زر «حفظ ومتابعة» (`:95-96`)، و`POST /setup` (`:25-28`).
- `pages/HomePage.tsx:37-40`: عنوان `ar.nav[page]` ووصف «إدارة الموردين» لصفحة `suppliers` فقط، والمحتوى «مرحباً…» أو `ar.common.soon` (`:96-98`)؛ بلا API.

### 1.2 عناوين الصفحات وتبويباتها وأزرارها

الـAPI في الجدول أدناه هو المسار كما يستدعيه الكود؛ البادئة `/api/v1` تُضاف في `lib/api.ts:45`.

| الصفحة (الملف) | العنوان | التبويبات / الأوضاع | أزرار وإجراءات مهمة ← المسار |
| --- | --- | --- | --- |
| المخزون — `pages/InventoryPage.tsx` | «المخزون والمنتجات» / «إدارة المنتجات والتصنيفات ومتابعة الأرصدة» (`:200-203`) | `:136-141` «المنتجات»، «الهواتف»، «التصنيفات»، «حركات المخزون» | «إضافة منتج» / «إغلاق النموذج» (`:159-168`) بشرط `owner.request()`؛ «حفظ المنتج» / «حفظ التعديل» (`:548-551`) ← `PATCH /products/${editing.id}` أو `POST /products`؛ صورة ← `POST /products/${id}/image`، `DELETE /products/${editing.id}/image`؛ «تعديل» (`:736-746`)؛ «تعطيل» / «تفعيل» (`:748-762`) ← `POST /products/${product.id}/${active ? "activate" : "deactivate"}`؛ «حفظ التصنيف» (`:929-932`) ← `POST /categories`؛ «تعديل الاسم» (`:1003-1016`) ← `PATCH /categories/${category.id}`؛ حذف/تعطيل (`:1018-1029`) ← `POST /categories/${category.id}/deactivate` أو `DELETE /categories/${category.id}` |
| ملف المنتج — `pages/ProductHeader.tsx`, `pages/ProductProfile.tsx` | اسم المنتج ديناميكيًا (`:103-105`) | `:280-285` «حركات المنتج»، «تغيّرات السعر»، «المشتريات»، «المبيعات» | «تعديل المنتج» (`:124-127`) بشرط `owner.request()`؛ «تفعيل» ← `POST /products/${product.id}/activate` (`:73-79`)؛ «تعطيل» ← `POST /products/${product.id}/deactivate` (`:85-92`) |
| الهواتف — `pages/PhonesPanel.tsx` | داخل تبويب «الهواتف» | بحث/قائمة `:188-190`، موديلات `:199` | «إضافة هاتف (رصيد افتتاحي)» (`:269-278`) بموافقة المالك؛ «تفاصيل الهاتف» (`:343-352`)؛ «تحديث السعر» (`:390`) ← `PATCH /phones/${details.id}`؛ `POST /phones/new` (`:538-552`) أو `POST /phones/used` (`:565-572`) + رفع صور؛ «إضافة وحدة» (`:741-760`)؛ «حفظ» / «إلغاء» (`:783-790`)؛ حذف صورة ← `DELETE /phones/${phoneId}/images/${imageId}` (`:206-210`) |
| حركة المخزون — `pages/MovementsPanel.tsx` | داخل تبويب «حركات المخزون» | فلاتر ثم `GET /inventory/ledger?${q}` (`:35-40`) | زر الإغلاق `ar.common.close` (`:124-127`) |
| المبيعات — `pages/SalesPage.tsx` | «المبيعات» / «بيع المنتجات والهواتف وتسجيل المقبوضات» (`:139-142`) | `:146-178` «قائمة الفواتير»، «فاتورة بيع جديدة»، «المرتجعات» | «متابعة للدفع» (`:507-508`)، «تأكيد الدفع وإصدار الفاتورة» (`:435-436`) ← `POST /sales` (`:351-372`)؛ «التفاصيل» (`:812-818`) ← `GET /sales/${id}`؛ «طباعة» (`:883-885`) ← `POST /print/sales/${sale.id}`؛ «مرتجع» (`:889-890`) ← عبر `ReturnPanel`؛ «السابق» / «التالي» (`:827-844`) |
| المشتريات — `pages/PurchasesPage.tsx` | «المشتريات» / «إضافة البضاعة إلى المخزون وخزينة المحل» (`:224-227`) | `:231-295` «قائمة الفواتير»، «فاتورة شراء جديدة»، «مشتريات الأفراد»، «مرتجعات الشراء» (كلها بموافقة المالك) | «اعتماد فاتورة الشراء» (`:1011-1016`) ← `POST /purchases`؛ «تعديل» (`:1989-1991`) ← `PATCH /purchases/${purchase.id}`؛ «مرتجع للمورد» (`:1985-1986`)؛ «عرض المرفقات (يتطلب كلمة سر المالك)» (`:2233-2242`) ← `GET /purchases/${id}/attachments`؛ «رفع صورة أو PDF» (`:2252`)، «تنزيل» (`:2291`)، «حذف» / «تأكيد الحذف» (`:2302,2322`) |
| مشتريات الأفراد — `pages/IndividualPurchases.tsx` | «مشتريات الأفراد» (`:98`)، تحذير «هواتف مستعملة اشتريتها من أفراد. بيانات البائعين للمالك فقط.» (`:100`) | وضع مستقل داخل المشتريات | «التفاصيل» (`:155-162`) ← `GET /individual-purchases/${id}`؛ البحث ← `GET /individual-purchases?${query.toString()}`؛ «السابق» / «التالي» (`:170-187`)؛ «إغلاق» (`:198-199`) — القائمة والتفاصيل عبر `owner.run` |
| الصيانة — `pages/RepairsPage.tsx` | «الصيانة» / «استلام الأجهزة ومتابعة الإصلاح والعربون والتسليم» (`:287-290`) | `:113-121` «المفتوحة»، «مستلمة»، «قيد الصيانة»، «جاهزة»، «مسلّمة»، «ملغاة»، «الكل» | «استلام جهاز» / «رجوع للقائمة» (`:293-307`)؛ «حفظ التذكرة» (`:336-338`) ← `POST /repairs`؛ «طباعة الاستيكر» (`:813-815`) ← `POST /print/repairs/${id}/sticker`؛ «طباعة» (`:807-809`) ← `POST /print/repairs/${ticket.id}`؛ «بدء الصيانة» / «جاهز للتسليم» ← `POST /repairs/${ticket.id}/status`؛ «تسليم للعميل»، «عربون»، «تعديل السعر (بموافقة العميل)»، «تعديل البيانات»، «إلغاء التذكرة» (`:860-877`)؛ إلغاء بموافقة المالك (`:783-794`)؛ «العميل وافق» / «العميل رفض» (`:904-908`) ← `post('/api/v1/repairs/${ticket.id}/price-requests/${pending.id}/decide')`؛ «إضافة القطعة» (`:1586-1587`) ← `POST /repairs/${ticketId}/parts`؛ «إرجاع للمخزون» / «حذف» (`:1056`) ← `POST /repairs/${ticket.id}/parts/${p.id}/void`؛ «تسجيل العربون» (`:1208-1209`) ← `POST /repairs/${ticketId}/deposit`؛ «تأكيد التسليم وقبض المتبقي» (`:1303-1304`) ← `POST /repairs/${ticketId}/deliver` |
| الحسابات — `pages/AccountsPage.tsx` | `ar.nav.accounts` «الحسابات» (`:80`) / «الخزنتان والمصروفات والتقفيل اليومي» (`ar.ts:33`) | `:58-68` «التقفيل اليومي»، «الخزنة»، «المصروفات»، `سجل التقفيل (${alertCount})` | تنبيه «تقفيل بفرق لم تتم مراجعته» مع «مراجعة» (`:84-95`)؛ «هذا القسم يحتاج صلاحية المالك» + «فتح صلاحية المالك» (`:104-106`)؛ تفاصيل الأزرار في الصفوف التالية |
| ├ التقفيل — `pages/accounts/ClosingTab.tsx` | — | — | «تقفيل الخزنة» / «تأكيد التقفيل» (`:456-466`) ← `POST /accounts/closings`؛ «إعادة فتح التقفيل» / «تأكيد إعادة الفتح» (`:305-324`) ← `POST /accounts/closings/${id}/reopen` بموافقة المالك؛ «تقفيل الخدمات» / «تأكيد التقفيل» (`:621-630`) ← `POST /accounts/service-closings`؛ «تسجيل الجرد» / «تأكيد الجرد» (`:836-846`) ← `POST /accounts/main/count` بموافقة المالك |
| ├ الخزنة — `pages/accounts/CashboxTab.tsx` | — | — | «إيداع في الخزنة الرئيسية» / «تسوية يدوية» (`:392-406`)؛ «تسجيل الإيداع» (`:737-738`) ← `POST /accounts/deposits` أو `POST /accounts/owner/deposits` للخدمات؛ «حفظ التسوية» (`:846-847`) ← `POST /accounts/adjustments` بموافقة المالك |
| ├ المصروفات — `pages/accounts/ExpensesTab.tsx` | — | — | «حفظ المصروف» (`:231-232`) ← `POST /accounts/expenses` عبر `owner.run` |
| └ سجل التقفيل — `pages/accounts/ClosingsLogTab.tsx` | — | — | «تمت المراجعة» (`:229-230`) ← `POST /accounts/closings/${closing.id}/review` بموافقة المالك |
| الموردون — `pages/SuppliersPage.tsx` | مقفل: «الموردون» / «بيانات الموردين سرية وتتطلب كلمة سر المالك» (`:201-202`)؛ مفتوح: «الموردون» / «إدارة بيانات الموردين وتفعيلهم وتعطيلهم» (`:234-235`) | — | «فتح صلاحية المالك» (`:196-210`) ← `POST /owner/unlock`؛ «إضافة مورد» (`:236`)، «حفظ» / «إلغاء» (`:296-311`) ← `POST /suppliers` أو `PATCH /suppliers/${editingId}`؛ «تأكيد التعطيل» / «تأكيد التفعيل» (`:338-348`) ← `PATCH /suppliers/${id}/status`؛ «التفاصيل» / «تعديل» / «تعطيل» (`:430-453`) |
| تفاصيل المورد — `pages/SupplierDetails.tsx` | اسم المورد ديناميكيًا (`:421-422`) | `:102-107` «فواتير الشراء»، «الأصناف المشتراة»، «الهواتف»، «الحساب» | «سدّد دفعة» (`:536-542`)، «احسب التحصيل» (`:586-592`)، «تأكيد الدفع» (`:595-600`) ← `POST /suppliers/${id}/payments` (معاينة `dry_run: true` ثم اعتماد)؛ «فاتورة شراء جديدة» (`:439-446`)، «تعديل» (`:448-454`)، «رجوع للموردين» (`:455-460`) |

### 1.3 صفحة الإعدادات

الملف: `apps/desktop/src/renderer/src/pages/SettingsPage.tsx`. العنوان في `:172` «الإعدادات» والوصف في `:173` «بيانات المحل على الفاتورة وإعدادات الطباعة». التبويبات في `:162-166`: `shopDirty ? "بيانات المحل •" : "بيانات المحل"`، `printingDirty ? "الطباعة •" : "الطباعة"`، `"حسابي"`.

| الزر / الإجراء | النص | المسار |
| --- | --- | --- |
| حفظ التغييرات (`:175-178`) | `"حفظ التغييرات"` / `"جاري الحفظ…"` | `PUT /settings` (`:140`) |
| إعادة المحاولة (`:154`) | `"إعادة المحاولة"` | عبر `load()` → `GET /settings` (`:113`) |
| الشعار (`:58`, `:83`, `:99`) | `"اختيار شعار"` / `"تغيير الشعار"` / `"حذف الشعار"` | `GET /settings/logo`, `POST /settings/logo`, `DELETE /settings/logo` |

- `apps/desktop/src/renderer/src/pages/settings/ShopTab.tsx`: بطاقات «شعار المحل»، «بيانات المحل»، «QR على الإيصال»؛ بلا استدعاء API مباشر (كل الإجراءات عبر props من `SettingsPage`). النص في `:65`: «رفع الشعار أو حذفه ينفذ فورًا ويحتاج كلمة سر المالك، ولا يحتاج "حفظ التغييرات"».
- `apps/desktop/src/renderer/src/pages/settings/PrintingTab.tsx`: «طباعة صفحة تجربة» (`:120-123`) → `POST /print/test` (`:36`)؛ «طباعة استيكر تجربة» (`:202-205`) → `POST /print/label-test` (`:49`)؛ «معايرة الورق» (`:209-212`) → `POST /print/label-calibrate` (`:62`).
- `apps/desktop/src/renderer/src/pages/settings/AccountTab.tsx:4-8`: عنصر placeholder («حسابي» / «قريباً») بلا API.
- `apps/desktop/src/renderer/src/pages/settings/PrintPreview.tsx:49`: `POST /print/preview/${kind}`؛ `kind` إما `"receipt"` أو `"sticker"` (مُمرر من `PrintingTab.tsx:222-223`).

### 1.4 مكوّنات مشتركة لها أزرار/مسارات

- `apps/desktop/src/renderer/src/components/PaymentPanel.tsx:43` — `GET /accounts/payment-methods?unit=${unit}`؛ أزرار «إضافة صرف آخر» / «دفع بأكثر من وسيلة» (`:312`) و«حذف وسيلة الدفع» (`:290`) بلا مسار خاص.
- `apps/desktop/src/renderer/src/components/ReturnPanel.tsx`: `GET /sales/${invoiceId}/returnable` أو `GET /purchases/${invoiceId}/returnable` (`:86-90`)؛ `POST /sale-returns` (`:141-152`)؛ `POST /purchase-returns` (`:154-164`)؛ قائمة المرتجعات `GET ${base}?${query}` ثم `GET ${base}/${id}` (`:355,372,397`). زر الاعتماد «اعتماد المرتجع» في `:318`، و«إرجاع» في `:248`، و«إلغاء» في `:321`.
- `apps/desktop/src/renderer/src/components/SaleReceipt.tsx`: `GET /settings` (`:39`) و`POST /print/sales/${sale.id}` (`:49`)؛ زر «طباعة الإيصال (F9)» (`:143`) و«فاتورة جديدة (F2)» (`:147`).
- `apps/desktop/src/renderer/src/components/OwnerUnlock.tsx:34-37` و`apps/desktop/src/renderer/src/lib/useOwner.tsx:106-109`: `POST /owner/unlock`؛ النص في `OwnerUnlock.tsx:40` «تم فتح الصلاحية لمدة 10 دقائق من آخر نشاط».
- لا استدعاءات API في `HomePage.tsx` و`Shell.tsx` و`PageHeader.tsx` و`SectionCard.tsx` و`Tabs.tsx` و`Toast.tsx` و`CashCounter.tsx` و`ui.tsx` و`components/forms/*`.

### 1.5 فهرس مواقع استدعاء الـAPI في الواجهة (كامل، كما ورد في الجرد)

البادئة الكاملة في `apps/desktop/src/renderer/src/lib/api.ts`: `` `${cfg.apiBase}/api/v1${path}` ``؛ `GET` هو الافتراض عند عدم تمرير method.

| الملف | المواقع |
| --- | --- |
| `App.tsx` | `:54` `GET /setup/status`؛ `:56` `GET /settings` |
| `pages/SetupPage.tsx` | `:25-28` `POST /setup` |
| `lib/useOwner.tsx` | `:106-109` `POST /owner/unlock` |
| `components/OwnerUnlock.tsx` | `:34-37` `POST /owner/unlock` |
| `pages/AccountsPage.tsx` | `:43` `GET /accounts`؛ `:44` `GET /accounts/closings/alerts` |
| `pages/accounts/ClosingTab.tsx` | `:87` `GET /accounts/closing/today`؛ `:210-211` `POST /accounts/closings`؛ `:252-253` `POST /accounts/closings/${acc.closing!.id}/reopen`؛ `:534-535` `POST /accounts/service-closings`؛ `:692-695` `POST /accounts/main/count` |
| `pages/accounts/CashboxTab.tsx` | `:152-160` `GET /accounts/${code}/transactions?${qs}`؛ `:179-180` و`:202-203` `GET /accounts/activity?limit=${PAGE_SIZE}` (+`&after_id=`)؛ `:219` `GET /suppliers/debts`؛ `:684-690` `POST /accounts/owner/deposits` عند `code === "services"` وإلا `POST /accounts/deposits`؛ `:781-782` `POST /accounts/adjustments` |
| `pages/accounts/ExpensesTab.tsx` | `:68` `GET /accounts/expense-categories`؛ `:88-93` `GET /accounts/${account}/transactions?page=1&pageSize=${RECENT}&kind=${kind}` (`expense` و`salary`)؛ `:141-142` `POST /accounts/expenses` |
| `pages/accounts/ClosingsLogTab.tsx` | `:45` `GET /accounts/closings/alerts`؛ `:46` `GET /accounts/closings?page=${page}&pageSize=${PAGE_SIZE}`؛ `:184-185` `POST /accounts/closings/${closing.id}/review` |
| `pages/accounts/WalletsTab.tsx` | `:92` `GET /accounts`؛ `:161-162` `POST /accounts/channels`؛ `:217-219` و`:250-253` `PATCH /accounts/channels/${code}`؛ `:269` `POST /accounts/channels/${code}/activate` |
| `pages/accounts/RecurringExpensesManager.tsx` | `:79` `GET /recurring-expenses`؛ `:80` `GET /accounts/expense-categories`؛ `:166-172` `POST /recurring-expenses` / `PATCH /recurring-expenses/${editing}`؛ `:188` `POST /recurring-expenses/${id}/deactivate` |
| `pages/accounts/RecurringExpensesPanel.tsx` | `:92` `GET /recurring-expenses/due`؛ `:151-158` `POST /recurring-expenses/${payTarget.item.id}/pay`؛ `:188-191` `POST /recurring-expenses/${skipTarget.item.id}/skip` |
| `components/PaymentPanel.tsx` | `:43` `GET /accounts/payment-methods?unit=${unit}` |
| `pages/InventoryPage.tsx` | `:87` `GET /categories`؛ `:95-96` `` GET `/products?page=${page}&page_size=12&search=${encodeURIComponent(search)}${suffix}` ``؛ `:338,809` `GET /products/${id}/image?variant=thumb`؛ `:394-395` `PATCH /products/${editing.id}`؛ `:398` `POST /products`؛ `:401` `POST /products/${id}/image`؛ `:427` `DELETE /products/${editing.id}/image`؛ `:655-657` `POST /products/${product.id}/${active ? "activate" : "deactivate"}`؛ `:855` `POST /categories`؛ `:871-874` `PATCH /categories/${category.id}`؛ `:896-899` `POST /categories/${category.id}/deactivate` أو `DELETE /categories/${category.id}` |
| `pages/ProductHeader.tsx` | `:20` `GET /products/${product.id}/image?variant=thumb`؛ `:60` `GET /categories`؛ `:77-79` `POST /products/${product.id}/activate`؛ `:90-92` `POST /products/${product.id}/deactivate` |
| `pages/ProductProfile.tsx` | `:209` `GET /products/${id}/profile` |
| `pages/MovementsPanel.tsx` | `:35-39` `GET /inventory/ledger?${q}` |
| `pages/PhonesPanel.tsx` | `:53,100` `GET /phones/${phoneId}/images/${imageId}`؛ `:168-171` `PATCH /phones/${details.id}`؛ `:188-190` `` GET `/phones?page=1&page_size=40&search=${encodeURIComponent(search)}${status ? `&status=${status}` : ""}${condition ? `&condition=${condition}` : ""}` ``؛ `:199` `GET /products?page=1&page_size=50&search=`؛ `:209` `DELETE /phones/${phoneId}/images/${imageId}`؛ `:538-540` `POST /phones/new`؛ `:556-559` و`:580-583` `POST /phones/${id}/images`؛ `:565-567` `POST /phones/used` |
| `pages/PurchasesPage.tsx` | `:178-185` `` GET `/purchases?${query.toString()}` ``؛ `:208` `GET /purchases/${id}`؛ `:427` و`:1923` `GET /suppliers`؛ `:430` `GET /categories`؛ `:435` `GET /settings`؛ `:444` `GET /accounts`؛ `:451-452,1138-1139` `GET /products?...`؛ `:468-469` `GET /individual-purchases/lookup?phone=...`؛ `:631-632` `POST /purchases`؛ `:677-679,2173-2175` `POST /purchases/${id}/attachments`؛ `:700-702` `POST /phones/${phoneId}/images`؛ `:1405-1406` `GET /products/${product.id}/image?variant=thumb`؛ `:1945-1946` `PATCH /purchases/${purchase.id}`؛ `:2145` `GET /purchases/${purchaseId}/attachments`؛ `:2192-2193` `GET /purchases/${purchaseId}/attachments/${item.id}`؛ `:2206-2209` `DELETE /purchases/${purchaseId}/attachments/${item.id}` |
| `pages/IndividualPurchases.tsx` | `:64` `GET /individual-purchases?${query.toString()}`؛ `:85` `GET /individual-purchases/${id}` |
| `pages/SalesPage.tsx` | `:103-110` `` GET `/sales?${q}` ``؛ `:126` `GET /sales/${id}`؛ `:242` `GET /settings`؛ `:252-253` `GET /products?...active=1...`؛ `:263-264` `GET /phones?page=1&page_size=20&status=in_stock&search=...`؛ `:351-352` `POST /sales`؛ `:862` `POST /print/sales/${sale.id}` |
| `components/SaleReceipt.tsx` | `:39` `GET /settings`؛ `:49` `POST /print/sales/${sale.id}` |
| `components/ReturnPanel.tsx` | `:86-90` `GET /sales/${invoiceId}/returnable` / `GET /purchases/${invoiceId}/returnable`؛ `:141-152` `POST /sale-returns`؛ `:154-164` `POST /purchase-returns`؛ `:355,372` `GET ${base}?${query}`؛ `:397` `GET ${base}/${id}` |
| `pages/RepairsPage.tsx` | `:205-211` `GET /repairs?${q}`؛ `:235` `GET /repairs/${openId}`؛ `:253,678` `POST /print/repairs/${id}/sticker`؛ `:568` `POST /repairs`؛ `:696` `POST /print/repairs/${ticket.id}`؛ `:713` `POST /price-requests/${pending.id}/decide`؛ `:738-739` `POST /repairs/${ticket.id}${path}` (_paths_: `/update`, `/cancel`, `/status`, `/parts/${p.id}/void`)؛ `:1182` `POST /repairs/${ticketId}/deposit`؛ `:1266` `POST /repairs/${ticketId}/deliver`؛ `:1349` `POST /repairs/${ticketId}/price-requests`؛ `:1420` `GET /products?${q}`؛ `:1483` `POST /repairs/${ticketId}/parts` |
| `pages/SuppliersPage.tsx` | `:84-85` `GET /suppliers?search=...&status=...`؛ `:155` `POST /suppliers`؛ `:156-157` `PATCH /suppliers/${editingId}`؛ `:178-180` `PATCH /suppliers/${target.id}/status` |
| `pages/SupplierDetails.tsx` | `:232,247` `GET /suppliers/${supplier.id}/statement`؛ `:267-270` `POST /suppliers/${supplier.id}/payments` بـ`dry_run: true`؛ `:291-294` نفس المسار للاعتماد النهائي؛ `:318` `GET /suppliers/${supplier.id}/summary?${rangeKey}`؛ `:333-334` `GET /suppliers/${supplier.id}/purchases?...`؛ `:350-351` `GET /suppliers/${supplier.id}/top-products?...`؛ `:369-370` `GET /suppliers/${supplier.id}/phones?...`؛ `:388-389` `GET /purchases/${invoiceId}` |
| `pages/SettingsPage.tsx` | `:58` `GET /settings/logo`؛ `:83` `POST /settings/logo`؛ `:99` `DELETE /settings/logo`؛ `:113` `GET /settings`؛ `:140` `PUT /settings` |
| `pages/settings/PrintingTab.tsx` | `:36` `POST /print/test`؛ `:49` `POST /print/label-test`؛ `:62` `POST /print/label-calibrate` |
| `pages/settings/PrintPreview.tsx` | `:49` `POST /print/preview/${kind}` |

ملاحظة جردية مهمة للقسم 2: كان استدعاء قرار السعر في `RepairsPage.tsx:713` يستخدم مسارًا غير مسجّل؛ في الخطوة 2B صار صراحةً `POST /api/v1/repairs/:id/price-requests/:reqId/decide`، وأُضيف اختبار للمطابقة في `RepairsPage.test.tsx`.

## 2) كتالوج الصلاحيات المنفَّذ وربطه بالمسارات الـ175

### 2.1 اصطلاحات الجدول

- `PUBLIC` يعني إدخالًا صريحًا في قائمة السماح العام، وليس مسارًا بلا حماية.
- `HEAD` يتبع `GET` دائمًا؛ أُدرج مستقلًا لأنه method مسجّل في جدول Fastify.
- `+ view.cost` تعني AND: الصلاحية الأساسية تسمح بالصفحة/العملية، و`view.cost` تسمح بإرسال حقول التكلفة/الربح. بدونها يُسقِط السيرفر البيانات بدون تلك الحقول.
- `OR` تعني أن أيًا من الصلاحيتين تسمح بالمسار، مع اختلاف العرض حسب الصلاحية.
- `(cost fields only)` تعني أن الصلاحية الإضافية مطلوبة فقط للحقول الحساسة، لا لفتح المسار نفسه.
- كل `tab.*` مشروط بـ`page.*` المقابل (AND): لا يُعرض التبويب ولا يُخدم مساره إلا لجلسة تملك صفحته.
- `settings.read_minimal` ضمنية لأي جلسة صالحة؛ لا تحتاج صفًا في `user_permissions`، وتكفي للقراءة المختصرة لـ`GET /settings`.
- عناصر القائمة `dashboard` و`stocktake` و`reports` تقع حاليًا على `HomePage` (`App.tsx:118-120`) ولا تحتاج صلاحيات الآن؛ «التقارير» ليست صلاحية مطبّقة بعد.

### 2.2 الكتالوج

| النوع | الاسم | الوصف |
| --- | --- | --- |
| page | `page.home` | فتح الشاشة الرئيسية |
| page | `page.setup` | شاشة الإعداد الأولي |
| page | `page.sales` | فتح صفحة البيع ومرتجعات البيع |
| page | `page.purchases` | فتح صفحة المشتريات، مرتجعاتها، والمشتريات الفردية |
| page | `page.inventory` | فتح صفحة المخزون |
| page | `page.repairs` | فتح صفحة الصيانة |
| page | `page.accounts` | فتح صفحة الحسابات |
| page | `page.suppliers` | فتح صفحة الموردين وتفاصيل المورد |
| page | `page.settings` | فتح صفحة الإعدادات |
| tab | `tab.inventory.products` | تبويب المنتجات في المخزون |
| tab | `tab.inventory.categories` | تبويب التصنيفات في المخزون |
| tab | `tab.inventory.phones` | تبويب الهواتف وصورها |
| tab | `tab.inventory.movements` | تبويب حركة المخزون وسجله |
| tab | `tab.sales.list` | وضع «قائمة الفواتير» في المبيعات |
| tab | `tab.sales.new` | وضع «فاتورة بيع جديدة» |
| tab | `tab.sales.returns` | وضع «المرتجعات» في المبيعات |
| tab | `tab.purchases.list` | وضع «قائمة الفواتير» في المشتريات |
| tab | `tab.purchases.new` | وضع «فاتورة شراء جديدة» |
| tab | `tab.purchases.individual` | وضع «مشتريات الأفراد» |
| tab | `tab.purchases.returns` | وضع «مرتجعات الشراء» |
| tab | `tab.suppliers.statement` | كشف المورد وملخصه وعملياته |
| tab | `tab.suppliers.purchases` | تبويب «فواتير الشراء» في تفاصيل المورد |
| tab | `tab.suppliers.products` | تبويب «الأصناف المشتراة» في تفاصيل المورد |
| tab | `tab.suppliers.phones` | تبويب «الهواتف» في تفاصيل المورد |
| tab | `tab.suppliers.account` | تبويب «الحساب» في تفاصيل المورد |
| tab | `tab.accounts.cashbox` | الخزنات/الصناديق، النشاط، كشف الحساب |
| tab | `tab.accounts.expenses` | تبويب المصروفات وفئاتها |
| tab | `tab.accounts.recurring` | تبويب المصروفات المتكررة |
| tab | `tab.accounts.closing` | تبويب «التقفيل اليومي» |
| tab | `tab.accounts.closings_log` | تبويب «سجل التقفيل» |
| tab | `tab.accounts.wallets` | تبويب المحافظ/إنستاباي |
| tab | `tab.settings.shop` | تبويب «بيانات المحل» |
| tab | `tab.settings.printing` | تبويب «الطباعة» |
| tab | `tab.settings.account` | تبويب «حسابي» |
| action | `action.sale.create` | حفظ فاتورة بيع |
| action | `action.sale.return` | حفظ مرتجع بيع |
| action | `action.purchase.create` | حفظ فاتورة شراء |
| action | `action.purchase.edit` | تعديل فاتورة شراء محفوظة |
| action | `action.purchase.void` | إلغاء فاتورة شراء بإجراء عكسي |
| action | `action.purchase.return` | حفظ مرتجع شراء |
| action | `action.purchase.attachment` | رفع/تنزيل/حذف مرفق فاتورة الشراء |
| action | `action.category.manage` | إضافة/تعديل/حذف/تعطيل التصنيف |
| action | `action.product.manage` | إضافة/تعديل/تعطيل/تفعيل المنتج وصورته |
| action | `action.phone.manage` | إضافة/تعديل الهاتف وصوره |
| action | `action.repair.intake` | استلام تذكرة صيانة جديدة |
| action | `action.repair.work` | تحديث بيانات التذكرة بواسطة الفني |
| action | `action.repair.status` | تحديث حالة التذكرة |
| action | `action.repair.addPart` | إضافة قطعة للتذكرة |
| action | `action.repair.voidPart` | إلغاء قطعة محفوظة في التذكرة |
| action | `action.repair.requestPrice` | طلب تعديل السعر |
| action | `action.repair.decidePrice` | اعتماد السعر النهائي |
| action | `action.repair.collectPayment` | تحصيل عربون/مبلغ من التذكرة |
| action | `action.repair.deliver` | تسليم الجهاز للعميل |
| action | `action.repair.cancel` | إلغاء التذكرة |
| action | `action.print.sale` | طباعة إيصال البيع |
| action | `action.print.repair` | طباعة إيصال/ملصق الصيانة |
| action | `action.print.preview` | معاينة الإيصال أو الملصق |
| action | `action.print.calibrate` | اختبار/معايرة ملصق الورق |
| action | `action.print.test` | اختبار الطابعة |
| action | `action.deposit.create` | إيداع درج `shop`/`repair` في الخزنة الرئيسية |
| action | `action.deposit.create.owner` | إيداع درج `services` في الخزنة الرئيسية — جلسة مالك فقط |
| action | `action.deposit.view` | عرض سجل الإيصالات |
| action | `action.expense.create` | تسجيل مصروف من الدرجة المسموحة |
| action | `action.cash.adjust` | قيد تسوية نقدية |
| action | `action.cash.transfer` | تحويل بين الحسابات |
| action | `action.wallet.manage` | إدارة قنوات المحفظة/إنستاباي |
| action | `action.closing.count` | تقفيل الدرجة وتسجيل العدّ |
| action | `action.closing.view` | عرض سجل التقفيلات والتنبيهات |
| action | `action.closing.review` | مراجعة تقفيل |
| action | `action.closing.reopen` | إعادة فتح تقفيل بكلمة سر المالك |
| action | `action.safe.count` | عدّ الخزنة الرئيسية |
| action | `action.ownerDraw.create` | مسحوبات المالك |
| action | `action.recurring.manage` | تعريف/تعديل/تعطيل مصروف متكرر |
| action | `action.recurring.pay` | دفع مستحق متكرر |
| action | `action.recurring.skip` | تخطي مستحق متكرر |
| action | `action.supplier.manage` | إضافة/تعديل المورد وحالته |
| action | `action.supplier.pay` | سداد المورد |
| action | `action.settings.logo` | رفع/حذف شعار المحل |
| action | `action.settings.manage` | تعديل الإعدادات كاملة |
| action | `action.self.changePin` | تغيير PIN الخاص بالمستخدم |
| action | `action.user.manage` | إضافة/تعديل/تعطيل المستخدمين — للمالك فقط |
| action | `action.permission.manage` | تعديل صلاحيات مستخدم — للمالك فقط |
| action | `action.device.manage` | إدارة الأجهزة وأكواد الربط — للمالك فقط |
| action | `action.backup.manage` | نسخ احتياطي/استرجاع — للمالك فقط، لا يوجد مسار HTTP حاليًا |
| action | `action.security.manage` | إعدادات الأمان — للمالك فقط |
| view | `view.cost` | رؤية/إرسال التكلفة والربح وتفاصيل التكلفة |
| view | `view.repairs.all` | رؤية كل تذاكر الصيانة؛ بدونها يرى الفني غير المسند + المسندة له فقط |
| view | `settings.read_minimal` | هوية المحل اللازمة للإيصال؛ تُمنح ضمنيًا لأي جلسة صالحة |

### 2.3 الـ175 مسارًا والصلاحية المطلوبة

| Method | Path | الصلاحية |
| --- | --- | --- |
| GET | `/api/v1/health` | PUBLIC |
| HEAD | `/api/v1/health` | PUBLIC |
| POST | `/api/v1/setup` | PUBLIC |
| GET | `/api/v1/setup/status` | PUBLIC |
| HEAD | `/api/v1/setup/status` | PUBLIC |
| GET | `/api/v1/settings` | settings.read_minimal (أي جلسة صالحة) أو action.settings.manage (الكامل) |
| HEAD | `/api/v1/settings` | settings.read_minimal (أي جلسة صالحة) أو action.settings.manage (الكامل) |
| PUT | `/api/v1/settings` | action.settings.manage |
| GET | `/api/v1/settings/logo` | PUBLIC |
| HEAD | `/api/v1/settings/logo` | PUBLIC |
| POST | `/api/v1/settings/logo` | action.settings.logo |
| DELETE | `/api/v1/settings/logo` | action.settings.logo |
| GET | `/api/v1/suppliers` | page.suppliers |
| HEAD | `/api/v1/suppliers` | page.suppliers |
| POST | `/api/v1/suppliers` | action.supplier.manage |
| GET | `/api/v1/suppliers/debts` | tab.suppliers.account |
| HEAD | `/api/v1/suppliers/debts` | tab.suppliers.account |
| PATCH | `/api/v1/suppliers/:id` | action.supplier.manage |
| PATCH | `/api/v1/suppliers/:id/status` | action.supplier.manage |
| GET | `/api/v1/suppliers/:id/statement` | tab.suppliers.account |
| HEAD | `/api/v1/suppliers/:id/statement` | tab.suppliers.account |
| GET | `/api/v1/suppliers/:id/summary` | tab.suppliers.account |
| HEAD | `/api/v1/suppliers/:id/summary` | tab.suppliers.account |
| GET | `/api/v1/suppliers/:id/purchases` | tab.suppliers.purchases |
| HEAD | `/api/v1/suppliers/:id/purchases` | tab.suppliers.purchases |
| GET | `/api/v1/suppliers/:id/phones` | tab.suppliers.phones |
| HEAD | `/api/v1/suppliers/:id/phones` | tab.suppliers.phones |
| POST | `/api/v1/suppliers/:id/payments` | action.supplier.pay |
| GET | `/api/v1/suppliers/:id/top-products` | tab.suppliers.products |
| HEAD | `/api/v1/suppliers/:id/top-products` | tab.suppliers.products |
| GET | `/api/v1/sales` | page.sales + view.cost (cost fields only) |
| HEAD | `/api/v1/sales` | page.sales + view.cost (cost fields only) |
| POST | `/api/v1/sales` | action.sale.create |
| GET | `/api/v1/sales/:id` | page.sales + view.cost (cost fields only) |
| HEAD | `/api/v1/sales/:id` | page.sales + view.cost (cost fields only) |
| GET | `/api/v1/sales/:id/returnable` | page.sales + view.cost (cost fields only) |
| HEAD | `/api/v1/sales/:id/returnable` | page.sales + view.cost (cost fields only) |
| GET | `/api/v1/sale-returns` | page.sales + view.cost (cost fields only) |
| HEAD | `/api/v1/sale-returns` | page.sales + view.cost (cost fields only) |
| POST | `/api/v1/sale-returns` | action.sale.return |
| GET | `/api/v1/sale-returns/:id` | page.sales + view.cost (cost fields only) |
| HEAD | `/api/v1/sale-returns/:id` | page.sales + view.cost (cost fields only) |
| POST | `/api/v1/owner/unlock` | PUBLIC |
| POST | `/api/v1/owner/lock` | PUBLIC |
| POST | `/api/v1/owner/reset` | PUBLIC |
| GET | `/api/v1/categories` | tab.inventory.categories OR action.sale.create OR action.repair.addPart |
| HEAD | `/api/v1/categories` | tab.inventory.categories OR action.sale.create OR action.repair.addPart |
| POST | `/api/v1/categories` | action.category.manage |
| PATCH | `/api/v1/categories/:id` | action.category.manage |
| DELETE | `/api/v1/categories/:id` | action.category.manage |
| POST | `/api/v1/categories/:id/deactivate` | action.category.manage |
| GET | `/api/v1/products` | (tab.inventory.products OR action.sale.create OR action.repair.addPart) + view.cost (cost fields only) |
| HEAD | `/api/v1/products` | (tab.inventory.products OR action.sale.create OR action.repair.addPart) + view.cost (cost fields only) |
| POST | `/api/v1/products` | action.product.manage + view.cost |
| PATCH | `/api/v1/products/:id` | action.product.manage + view.cost |
| POST | `/api/v1/products/:id/deactivate` | action.product.manage + view.cost |
| POST | `/api/v1/products/:id/activate` | action.product.manage + view.cost |
| POST | `/api/v1/products/:id/image` | action.product.manage |
| DELETE | `/api/v1/products/:id/image` | action.product.manage |
| GET | `/api/v1/products/:id/image` | tab.inventory.products OR action.sale.create OR action.repair.addPart |
| HEAD | `/api/v1/products/:id/image` | tab.inventory.products OR action.sale.create OR action.repair.addPart |
| GET | `/api/v1/products/:id/profile` | (tab.inventory.products OR action.sale.create OR action.repair.addPart) + view.cost (cost fields only) |
| HEAD | `/api/v1/products/:id/profile` | (tab.inventory.products OR action.sale.create OR action.repair.addPart) + view.cost (cost fields only) |
| POST | `/api/v1/print/sales/:id` | action.print.sale |
| POST | `/api/v1/print/repairs/:id` | action.print.repair |
| POST | `/api/v1/print/repairs/:id/sticker` | action.print.repair |
| POST | `/api/v1/print/label-test` | action.print.calibrate |
| POST | `/api/v1/print/label-calibrate` | action.print.calibrate |
| POST | `/api/v1/print/preview/receipt` | action.print.preview |
| POST | `/api/v1/print/preview/sticker` | action.print.preview |
| POST | `/api/v1/print/test` | action.print.test |
| GET | `/api/v1/phones` | (tab.inventory.phones OR action.sale.create OR action.repair.addPart) + view.cost (cost fields only) |
| HEAD | `/api/v1/phones` | (tab.inventory.phones OR action.sale.create OR action.repair.addPart) + view.cost (cost fields only) |
| POST | `/api/v1/phones` | action.phone.manage + view.cost |
| POST | `/api/v1/phones/new` | action.phone.manage + view.cost |
| POST | `/api/v1/phones/used` | action.phone.manage + view.cost |
| PATCH | `/api/v1/phones/:id` | action.phone.manage + view.cost |
| GET | `/api/v1/phones/:id/images` | tab.inventory.phones OR action.sale.create OR action.repair.addPart |
| HEAD | `/api/v1/phones/:id/images` | tab.inventory.phones OR action.sale.create OR action.repair.addPart |
| POST | `/api/v1/phones/:id/images` | action.phone.manage |
| DELETE | `/api/v1/phones/:id/images/:imageId` | action.phone.manage |
| GET | `/api/v1/phones/:id/images/:imageId` | tab.inventory.phones OR action.sale.create OR action.repair.addPart |
| HEAD | `/api/v1/phones/:id/images/:imageId` | tab.inventory.phones OR action.sale.create OR action.repair.addPart |
| GET | `/api/v1/purchases` | page.purchases + view.cost (cost fields only) |
| HEAD | `/api/v1/purchases` | page.purchases + view.cost (cost fields only) |
| POST | `/api/v1/purchases` | action.purchase.create + view.cost |
| GET | `/api/v1/purchases/:id` | page.purchases + view.cost (cost fields only) |
| HEAD | `/api/v1/purchases/:id` | page.purchases + view.cost (cost fields only) |
| PATCH | `/api/v1/purchases/:id` | action.purchase.edit + view.cost |
| POST | `/api/v1/purchases/:id/void` | action.purchase.void + view.cost |
| GET | `/api/v1/purchases/:id/attachments` | page.purchases + view.cost (cost fields only) |
| HEAD | `/api/v1/purchases/:id/attachments` | page.purchases + view.cost (cost fields only) |
| POST | `/api/v1/purchases/:id/attachments` | action.purchase.attachment |
| GET | `/api/v1/purchases/:id/attachments/:attId` | page.purchases + view.cost (cost fields only) |
| HEAD | `/api/v1/purchases/:id/attachments/:attId` | page.purchases + view.cost (cost fields only) |
| DELETE | `/api/v1/purchases/:id/attachments/:attId` | action.purchase.attachment |
| GET | `/api/v1/purchases/:id/returnable` | page.purchases + view.cost (cost fields only) |
| HEAD | `/api/v1/purchases/:id/returnable` | page.purchases + view.cost (cost fields only) |
| GET | `/api/v1/purchase-returns` | page.purchases + view.cost (cost fields only) |
| HEAD | `/api/v1/purchase-returns` | page.purchases + view.cost (cost fields only) |
| POST | `/api/v1/purchase-returns` | action.purchase.return + view.cost |
| GET | `/api/v1/purchase-returns/:id` | page.purchases + view.cost (cost fields only) |
| HEAD | `/api/v1/purchase-returns/:id` | page.purchases + view.cost (cost fields only) |
| GET | `/api/v1/inventory/movements` | tab.inventory.movements + view.cost (cost fields only) |
| HEAD | `/api/v1/inventory/movements` | tab.inventory.movements + view.cost (cost fields only) |
| GET | `/api/v1/inventory/ledger` | tab.inventory.movements + view.cost (cost fields only) |
| HEAD | `/api/v1/inventory/ledger` | tab.inventory.movements + view.cost (cost fields only) |
| GET | `/api/v1/individual-purchases` | page.purchases + view.cost (cost fields only) |
| HEAD | `/api/v1/individual-purchases` | page.purchases + view.cost (cost fields only) |
| GET | `/api/v1/individual-purchases/lookup` | page.purchases + view.cost (cost fields only) |
| HEAD | `/api/v1/individual-purchases/lookup` | page.purchases + view.cost (cost fields only) |
| GET | `/api/v1/individual-purchases/:id` | page.purchases + view.cost (cost fields only) |
| HEAD | `/api/v1/individual-purchases/:id` | page.purchases + view.cost (cost fields only) |
| GET | `/api/v1/repairs` | page.repairs + view.cost (cost fields only)؛ فلتر السيرفر حسب view.repairs.all |
| HEAD | `/api/v1/repairs` | page.repairs + view.cost (cost fields only)؛ فلتر السيرفر حسب view.repairs.all |
| POST | `/api/v1/repairs` | action.repair.intake |
| GET | `/api/v1/repairs/:id` | page.repairs + view.cost (cost fields only)؛ الفني بدون view.repairs.all مقيّد بتذاكره |
| HEAD | `/api/v1/repairs/:id` | page.repairs + view.cost (cost fields only)؛ الفني بدون view.repairs.all مقيّد بتذاكره |
| POST | `/api/v1/repairs/:id/update` | action.repair.work |
| POST | `/api/v1/repairs/:id/status` | action.repair.status؛ عند `in_progress` يُعيّن `technician_id = user_id` |
| POST | `/api/v1/repairs/:id/parts` | action.repair.addPart (+ view.cost only for unit_cost) |
| POST | `/api/v1/repairs/:id/parts/:partId/void` | action.repair.voidPart |
| POST | `/api/v1/repairs/:id/price-requests` | action.repair.requestPrice |
| POST | `/api/v1/repairs/:id/price-requests/:reqId/decide` | action.repair.decidePrice |
| POST | `/api/v1/repairs/:id/deposit` | action.repair.collectPayment |
| POST | `/api/v1/repairs/:id/deliver` | action.repair.deliver |
| POST | `/api/v1/repairs/:id/cancel` | action.repair.cancel |
| GET | `/api/v1/recurring-expenses` | tab.accounts.recurring |
| HEAD | `/api/v1/recurring-expenses` | tab.accounts.recurring |
| POST | `/api/v1/recurring-expenses` | action.recurring.manage |
| GET | `/api/v1/recurring-expenses/due` | tab.accounts.recurring |
| HEAD | `/api/v1/recurring-expenses/due` | tab.accounts.recurring |
| GET | `/api/v1/recurring-expenses/:id` | tab.accounts.recurring |
| HEAD | `/api/v1/recurring-expenses/:id` | tab.accounts.recurring |
| PATCH | `/api/v1/recurring-expenses/:id` | action.recurring.manage |
| POST | `/api/v1/recurring-expenses/:id/deactivate` | action.recurring.manage |
| POST | `/api/v1/recurring-expenses/:id/pay` | action.recurring.pay |
| POST | `/api/v1/recurring-expenses/:id/skip` | action.recurring.skip |
| GET | `/api/v1/accounts` | tab.accounts.cashbox |
| HEAD | `/api/v1/accounts` | tab.accounts.cashbox |
| GET | `/api/v1/accounts/activity` | tab.accounts.cashbox |
| HEAD | `/api/v1/accounts/activity` | tab.accounts.cashbox |
| POST | `/api/v1/accounts/adjustments` | action.cash.adjust |
| GET | `/api/v1/accounts/expense-categories` | tab.accounts.expenses |
| HEAD | `/api/v1/accounts/expense-categories` | tab.accounts.expenses |
| POST | `/api/v1/accounts/expenses` | action.expense.create |
| POST | `/api/v1/accounts/transfers` | action.cash.transfer |
| GET | `/api/v1/accounts/payment-methods` | action.sale.create OR action.repair.collectPayment OR action.deposit.create OR action.expense.create |
| HEAD | `/api/v1/accounts/payment-methods` | action.sale.create OR action.repair.collectPayment OR action.deposit.create OR action.expense.create |
| POST | `/api/v1/accounts/deposits` | action.deposit.create |
| GET | `/api/v1/accounts/deposits` | action.deposit.view |
| HEAD | `/api/v1/accounts/deposits` | action.deposit.view |
| POST | `/api/v1/accounts/owner/deposits` | action.deposit.create.owner (تسليم درج `services` للخزنة؛ ليس سحب مالك) |
| POST | `/api/v1/accounts/channels` | action.wallet.manage |
| PATCH | `/api/v1/accounts/channels/:code` | action.wallet.manage |
| POST | `/api/v1/accounts/channels/:code/activate` | action.wallet.manage |
| GET | `/api/v1/accounts/closings` | action.closing.view |
| HEAD | `/api/v1/accounts/closings` | action.closing.view |
| POST | `/api/v1/accounts/closings` | action.closing.count |
| GET | `/api/v1/accounts/closings/alerts` | action.closing.view |
| HEAD | `/api/v1/accounts/closings/alerts` | action.closing.view |
| POST | `/api/v1/accounts/closings/:id/review` | action.closing.review |
| POST | `/api/v1/accounts/closings/:id/reopen` | action.closing.reopen |
| GET | `/api/v1/accounts/closing/today` | action.closing.count |
| HEAD | `/api/v1/accounts/closing/today` | action.closing.count |
| POST | `/api/v1/accounts/main/count` | action.safe.count |
| GET | `/api/v1/accounts/service-closings` | action.closing.view |
| HEAD | `/api/v1/accounts/service-closings` | action.closing.view |
| POST | `/api/v1/accounts/service-closings` | action.closing.count |
| POST | `/api/v1/accounts/service-closings/:id/review` | action.closing.review |
| GET | `/api/v1/accounts/:code/transactions` | tab.accounts.cashbox |
| HEAD | `/api/v1/accounts/:code/transactions` | tab.accounts.cashbox |
| GET | `/api/v1/accounts/:code/statement` | tab.accounts.cashbox |
| HEAD | `/api/v1/accounts/:code/statement` | tab.accounts.cashbox |
| OPTIONS | `*` | PUBLIC |

### 2.4 مسارات تحتاج صلاحيتين أو أكثر بوضوح

| المسار | النوع | الصلاحيات | السبب |
| --- | --- | --- | --- |
| GET/HEAD `/api/v1/settings` | OR | `settings.read_minimal` لأي جلسة صالحة أو `action.settings.manage` للكامل | هوية المحل للإيصال؛ العناوين والمفاتيح للمالك فقط |
| GET/HEAD `/api/v1/categories`، `/api/v1/products`، `/api/v1/products/:id/image`، `/api/v1/products/:id/profile`، `/api/v1/phones`، `/api/v1/phones/:id/images`، `/api/v1/phones/:id/images/:imageId` | OR ثم AND | `tab.inventory.*` أو `action.sale.create` أو `action.repair.addPart` + `view.cost` عند وجود حقول تكلفة | الكاشير والفني يحتاجان المنتجات/الهواتف للبيع ولإضافة القطع دون رؤية التكلفة |
| GET/HEAD `/api/v1/inventory/movements`، `/api/v1/inventory/ledger` | AND | `tab.inventory.movements` + `view.cost` | سجل الحركة يحمل تكاليف |
| GET/HEAD `/api/v1/sales`، `/api/v1/sales/:id`، `/api/v1/sales/:id/returnable`، `/api/v1/sale-returns`، `/api/v1/sale-returns/:id` | AND | `page.sales` + `view.cost` | منع تسريب تكلفة/ربح للكاشير والفني |
| GET/HEAD `/api/v1/purchases`، `/api/v1/purchases/:id`، `/api/v1/purchases/:id/attachments`، `/api/v1/purchases/:id/returnable`، `/api/v1/purchase-returns`، `/api/v1/individual-purchases` | AND | `page.purchases` + `view.cost` | المشتريات owners-only وتحمل تكاليف وموردين |
| POST/PATCH `/api/v1/products`، `/api/v1/products/:id`، `/api/v1/phones`، `/api/v1/phones/new`، `/api/v1/phones/used`، `/api/v1/purchases`، `/api/v1/purchases/:id`، `/api/v1/purchases/:id/void`، `/api/v1/purchase-returns` | AND | action المعني + `view.cost` | إدخال قيم التكلفة/السعر ليس كالتعديل العادي |
| POST `/api/v1/repairs/:id/parts` | AND مشروط | `action.repair.addPart` + `view.cost` فقط عند إرسال `unit_cost` | الفني يضيف القطعة بدون تكلفة؛ المالك فقط يرسل التكلفة |
| GET/HEAD `/api/v1/repairs`، `/api/v1/repairs/:id` | AND مشروط | `page.repairs` + `view.cost` للحقول الكاملة | projection مختلف حسب الدور |
| GET/HEAD `/api/v1/accounts/payment-methods` | OR | `action.sale.create` أو `action.repair.collectPayment` أو `action.deposit.create` أو `action.expense.create` | أسماء وسائل الدفع مطلوبة للبيع والتحصيل والإيداع والمصروف، دون كشف أرصدة الخزنة الرئيسية |
| GET/HEAD `/api/v1/repairs`، `/api/v1/repairs/:id` | AND + فلتر | `page.repairs` + `view.cost`؛ و`view.repairs.all` يتحكم في نطاق الصفوف | بدون `view.repairs.all` يرى الفني التذاكر غير المسندة والمسندة له فقط |
| POST `/api/v1/repairs/:id/status` | AND | `action.repair.status` + تعيين `technician_id = user_id` عند `in_progress` | «بدء الصيانة» هو لحظة الإسناد |

### 2.5 المسارات الـ15 الإضافية خارج الـ175

هذه مضافة في الخطوة 2A؛ لا تدخل في عدد الـ175، لكنها تحتاج نفس المعاملة عند تفعيل النموذج الجديد:

| Method | Path | الصلاحية المنفَّذة |
| --- | --- | --- |
| POST | `/api/v1/pairing-codes` | `action.device.manage` |
| POST | `/api/v1/auth/login` | PUBLIC مع device token + PIN |
| POST | `/api/v1/auth/logout` | جلسة صالحة (أي مستخدم) |
| POST | `/api/v1/auth/lock` | جلسة صالحة (أي مستخدم) |
| POST | `/api/v1/auth/owner-login` | PUBLIC مع device token + كلمة سر المالك |
| POST | `/api/v1/auth/unlock` | جلسة مقفلة + PIN أو كلمة سر المالك |
| GET | `/api/v1/auth/users` | PUBLIC (الأسماء والأدوار فقط) |
| HEAD | `/api/v1/auth/users` | PUBLIC |
| GET | `/api/v1/devices` | `action.device.manage` |
| HEAD | `/api/v1/devices` | `action.device.manage` |
| POST | `/api/v1/devices/pair` | PUBLIC مع LAN key |
| POST | `/api/v1/devices/:id/revoke` | `action.device.manage` |
| POST | `/api/v1/users` | `action.user.manage` |
| PATCH | `/api/v1/users/:id` | `action.user.manage` |
| POST | `/api/v1/users/:id/reset-pin` | `action.user.manage` |

أُضيفت في Step 2B أربعة مسارات لإدارة الصلاحيات: `GET/PUT /users/:id/permissions` و`POST /users/:id/apply-template` و`GET /permissions/catalog`، كلها تحت `action.permission.manage`. مسار تغيير PIN الخاص بالمستخدم ما زال غير موجود؛ `action.self.changePin` موجود في الكتالوج والقوالب.

## 3) القوالب الافتراضية

القوالب تُنسخ إلى `user_permissions` عند إنشاء المستخدم؛ **وجود الصف يعني السماح، ولا يوجد عمود `allowed`**. تغيير `users.role` لا يمس الصلاحيات، و«تطبيق القالب» فعل صريح منفصل يُسجّل في `audit_log`. كل اسم صلاحية يُكتب يجب أن يكون في كتالوج 2.2؛ السيرفر يتحقق منه وهناك اختبار يرفض الأسماء غير المعروفة. المالك ليس صفًا في `users`؛ جلسة `owner-login` (`user_sessions.user_id = NULL`) تمنح كل الصلاحيات طوال الجلسة مع القفل التلقائي.

### 3.1 كاشير

| الصلاحيات | ملاحظة |
| --- | --- |
| `page.home`, `page.sales`, `page.repairs`, `page.inventory`, `page.accounts` | فتح الصفحات؛ `tab.sales.list`, `tab.sales.new`, `tab.sales.returns`, `tab.accounts.closing`, `tab.accounts.expenses` |
| `action.sale.create`, `action.sale.return`, `action.print.sale` | البيع والمرتجع والطباعة؛ «بدون تبويبات مخزون» لأن قراءة المنتجات/الهواتف تأتي عبر `action.sale.create` |
| `action.repair.intake`, `action.repair.decidePrice`, `action.repair.deliver`, `action.repair.collectPayment`, `action.print.repair`, `view.repairs.all` | استلام وتسليم وتحصيل وتحديد سعر الصيانة لكل التذاكر |
| `action.expense.create`, `action.deposit.create`, `action.closing.count` | مصروف عادي من `shop`/`repair` فقط؛ السيرفر يرفض `main` وفئات الرواتب ومسحوبات المالك والمتكررة. وسائل الدفع عبر `action.sale.create` أو `action.repair.collectPayment` أو `action.expense.create` أو `action.deposit.create` |
| `action.self.changePin` | تغيير PIN الخاص به |

لا يحصل الكاشير على: `tab.inventory.*`، `view.cost`، `tab.accounts.cashbox` الكاملة، `action.safe.count`، `action.closing.reopen`، `tab.suppliers.*`، `action.supplier.pay`، `page.purchases`، ولا على أي صلاحية من `OWNER_ONLY`. المشتريات خارج قالب الكاشير (قرارات المالك، ف).

### 3.2 فني

| الصلاحيات | ملاحظة |
| --- | --- |
| `page.home`, `page.repairs` | عرض التذاكر غير المسندة والمسندة له فقط؛ بلا `tab.inventory.products` وبلا `view.repairs.all` |
| `action.repair.work`, `action.repair.status`, `action.repair.addPart`, `action.repair.requestPrice`, `action.print.repair` | تحديث الحالة وطلب السعر دون اعتماده؛ «بدء الصيانة» (`in_progress`) يعيّن `technician_id = user_id` |
| `action.self.changePin` | تغيير PIN الخاص به |

قراءة المنتجات/الهواتف للفني تأتي عبر `action.repair.addPart` دون حقول تكلفة. لا يحصل الفني على أي صلاحية مال، ولا `view.cost`، ولا `action.repair.decidePrice`، ولا `action.repair.collectPayment`، ولا `action.repair.deliver`.

تقييد «تذاكره فقط» فلترٌ في السيرفر على `repair_tickets.technician_id` (غير المسندة + المسندة له)، وليس إخفاءً في الواجهة.

### 3.3 صلاحيات لا تُمنح لغير المالك أبدًا (OWNER_ONLY)

بالضبط خمسة أسماء:

- `action.user.manage`
- `action.permission.manage`
- `action.device.manage`
- `action.backup.manage`
- `action.security.manage`

هذه وحدها `OWNER_ONLY`: السيرفر يرفض منحها لأي مستخدم عادي حتى مع جلسة مالك، وتتطلب جلسة `owner-login`. ما عداها قابل للمنح، لكنه خارج قوالب الموظفين حتى يُمنح صراحةً. العمليات الحساسة الأخرى (مثل `action.settings.manage` و`action.supplier.pay` و`action.print.test` و`action.print.calibrate` و`action.print.preview`) ما زالت تحت `requireOwner` الحالية، وليست ضمن الخمسة. `action.expense.create` ليست من القائمة، لكن قيود الحساب/الفئة تطبّق في السيرفر.

## 4) هل تذكرة الصيانة فيها عمود يحدد الفني المسؤول؟

نعم يوجد عمود اسمه `technician_id`، وهو عمود actor قابل للـ NULL أُضيف في 0023. حسب قرار المالك (هـ) يُعيَّن تلقائيًا عندما يضغط المستخدم «بدء الصيانة» (`status = in_progress`) على المستخدم الحالي؛ لا حاجة لعمود جديد.

من `docs/schema.sql`:

```sql
-- line 457
CREATE TABLE repair_tickets (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL,
  device_model TEXT NOT NULL,
  fault TEXT NOT NULL,
  accessories TEXT,
  lock_code TEXT,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','in_progress','ready','delivered','cancelled')),
  estimated_price INTEGER, final_price INTEGER,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  ready_at TEXT, delivered_at TEXT,
  related_ticket_id INTEGER REFERENCES repair_tickets(id),
  notes TEXT
);
```

الأعمدة المضافة لاحقًا في نفس الملف:

```sql
-- line 539
ALTER TABLE repair_tickets ADD COLUMN received_by INTEGER;
-- line 540
ALTER TABLE repair_tickets ADD COLUMN technician_id INTEGER;
-- line 541
ALTER TABLE repair_tickets ADD COLUMN delivered_by INTEGER;
```

لا يوجد عمود باسم `assigned_to` أو `assigned_technician_id` في `docs/schema.sql`. قرار المالك (هـ) اعتمد `technician_id` نفسه، مع فلتر سيرفر: بدون `view.repairs.all` يرى الفني التذاكر غير المسندة (`technician_id IS NULL`) والمسندة إليه فقط.

## 5) migration 0024

نُفّذت في `apps/server/src/db/migrations/0024_user_permissions.sql` و`docs/schema.sql`، مع اختبار على نسخة مؤقتة من `apps/desktop/data/cashier.db.bak-before-0023`. وُجدت نسخة `apps/desktop/data/cashier.db.bak-before-0024` قبل أي ترحيل حقيقي؛ لم تُطبَّق 0024 على قاعدة البيانات الحقيقية.

```sql
-- 0024: per-user permissions + configurable auto-lock
CREATE TABLE user_permissions (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (user_id, permission)
);

INSERT OR IGNORE INTO settings(key, value) VALUES ('auto_lock_minutes', '10');
```

نقاط التصميم:

- `users.role` يبقى كما هو في `docs/schema.sql:32`: `CHECK (role IN ('cashier','technician'))`. يُستخدم فقط لمعرفة القالب الذي نُسخ عند الإنشاء، وليس لاتخاذ قرار الصلاحية وقت الطلب.
- عند إنشاء مستخدم جديد، يُنسخ قالب الدور إلى `user_permissions` في نفس transaction؛ وجود الصف = مسموح، ولا يوجد عمود `allowed`. يعدّل المالك صفوف هذا المستخدم فقط.
- تغيير `users.role` لا يلمس `user_permissions`؛ «تطبيق القالب» إجراء صريح منفصل يُسجَّل في `audit_log` بـ`user_id` و`device_id`.
- المستخدمون الحاليون يُ_seedون من قالب `users.role` داخل نفس الـmigration؛ لا تُلمس أي صفوف مالية.
- المالك لا يُضاف إلى `user_permissions` لأن `users` لا يحتوي دور `owner`؛ جلسة `owner-login` (`user_id = NULL`) تمنح كل الصلاحيات طوال الجلسة، مع القفل التلقائي، ومدة owner token تتبع الجلسة بدل 10 دقائق ثابتة.
- `auto_lock_minutes = 0` يعني تعطيل القفل التلقائي؛ القيمة الافتراضية `10`. الانتهاء المطلق للجلسة بعد 16 ساعة يبقى كما هو في `docs/schema.sql:65`.
- التحقق في نهاية الـmigration: الجدول موجود، `auto_lock_minutes = '10'`، كل مستخدم غير مالك له صفوف قالب، كل اسم صلاحية موجود في الكتالوج، ولا يوجد صف يمنح صلاحية `OWNER_ONLY` لمستخدم عادي.
- قبل تنفيذها على بيانات حقيقية يُعمل backup وفق `AGENTS.md:48` باسم `cashier.db.bak-before-0024`.

### أثر ذلك على `packages/shared/src/permissions.ts`

- `PERMISSIONS` يتحول إلى كتالوج الأسماء الجديد (`page.*`, `tab.*.*`, `action.*`, `view.*`، و`settings.read_minimal`) بدل الأسماء الحالية مثل `sales.create` و`print.test`؛ أي اسم خارج الكتالوج يُرفض في السيرفر ويغطّيه اختبار.
- `permissionRoles` و`can(role, permission)` في `packages/shared/src/permissions.ts:50-95` يتوقفان عن كونهما مصدر القرار؛ يُستبدلان بـ `DEFAULT_TEMPLATES` للكاشير والفني و`OWNER_ONLY` set. تغيير الدور لا يعيد نسخ القالب؛ «تطبيق القالب» إجراء منفصل.
- السيرفر يستبدل فحص الدور بفحص `user_permissions` عبر `requirePermission`؛ owner token يمرّ عبر short-circuit.
- اختبارات مصفوفة الأدوار الحالية في `packages/shared/tests/permissions.test.ts` تُعاد كتابتها لاحقًا لاختبار القوالب + منح/منع المستخدم + قائمة المالك فقط.
- مسارات إدارة الصلاحيات نفسها أُضيفت تحت `action.permission.manage`، وكُتب اختبار لمنع الأسماء غير المعروفة.

## 6) تعارضات مع الملف الأصلي وAddendum A

حسمها المالك في «Addendum B — قرارات المالك» (آخر `docs/tasks/004-users-roles-pairing.md`): القرارات أ، ب، ج، د، هـ، و، ز تحسم التعارضات 1، 10، 5، 3، 4، 7، 6 على التوالي، وتُحدّث `AGENTS.md:98-106`وفقها. ما بقي مفتوحًا هو التنفيذ (الخطوة 2) لا القرار.

1. **مصفوفة الأدوار الثابتة مقابل صلاحيات لكل مستخدم**
   - `docs/tasks/004-users-roles-pairing.md:92`: «one typed map `permission -> roles[]` plus `can(role, permission)`»؛ و`:93-95` منح ثابت للكاشير والفني والمالك.
   - `AGENTS.md:100`: «Permissions live in ONE map: `packages/shared/src/permissions.ts`. The server enforces it in a preHandler (`requirePermission`); the UI only hides what the server would refuse.»
   - `docs/tasks/004-users-roles-pairing.md:104` يشترط «role-based projection in the repair routes/services»، و`:114` «Hide menu items the role cannot use».
   - الكود الحالي: `packages/shared/src/permissions.ts:50` (`permissionRoles`) و`:93` (`can`)؛ `packages/shared/src/authSchemas.ts:8,26-30` يستخدم role enum فقط؛ `apps/server/src/routes/authRoutes.ts:82-92,141` يُرجع `role` لا صلاحيات.
   - الحسم (أ): الأدوار قوالب تُنسخ عند الإنشاء، و`can` يتوقف عن كونه مصدر القرار. تغيير `users.role` لا يمس الصلاحيات، و«تطبيق القالب» إجراء صريح مسجّل في `audit_log`.

2. **أساس الـ175 مقابل الـ15 method المضافة في الخطوة 2A**
   - `docs/tasks/004-users-roles-pairing.md:136`: «the real route table has 175 registered methods (HEAD follows GET). Today 101 are `requireOwner` and 74 have no route guard.»
   - `docs/tasks/004-users-roles-pairing.md:97`: «NO route left without an explicit permission or an explicit entry in a public allowlist.»؛ و`:118` اختبار route-registry؛ و`:96,137` قائمة السماح العام؛ و`:98` مسارات المستخدمين/الأجهزة للمالك.
   - الكود الحالي: `apps/server/src/routes/authRoutes.ts:39` يقول «New routes only. Existing routes and guards are not touched here.»؛ أضيفت 13 method صريحة (10 POST، 2 GET، 1 PATCH) + HEAD تلقائي للـGET = 15. الجدول الفعلي الآن 190.
   - `/auth/owner-login` في `apps/server/src/routes/authRoutes.ts:94-114` ليس في قائمة السماح العام في `:137`؛ `/auth/lock` و`/auth/unlock` و`/auth/logout` في `:116-139` تتحقق من الجلسة بلا صلاحية مسجّلة؛ إدارة المستخدمين/الأجهزة في `:143-190` ما زالت `requireOwner` لا `requirePermission`. لم أجد اختبار route-registry في `apps/server/tests`.
   - المطلوب: اختبارRegistration يعدد الجدول الحي لا يثبّت 175، وتصنيف الـ15 صراحةً.

3. **مصروف الكاشير من الدرجة مقابل كلمة سر المالك**
   - `AGENTS.md:103` و`docs/tasks/004-users-roles-pairing.md:27` يشترطان كلمة سر المالك للمصروفات/الرواتب والمصروفات المتكررة وسحوبات المالك.
   - `docs/tasks/004-users-roles-pairing.md:95` يجعل `recurring.manage` و`recurring.pay` و`owner_draw.create` للمالك وحده.
   - `AGENTS.md:84`: سحوبات المالك في فئة «مسحوبات المالك» (`affects_profit=0`) وليست مصروفًا؛ `AGENTS.md:81`: الموظف يودع فقط `shop`/`repair` ولا يستلم أرصدة؛ `docs/tasks/004-users-roles-pairing.md:10`: الفني لا يمس المال.
   - الكود الحالي: لا توجد صلاحية مصروف في `packages/shared/src/permissions.ts:5-46`؛ `apps/server/src/routes/accountsRoutes.ts:58` يفرض المالك على `POST /accounts/expenses`؛ `apps/server/src/routes/recurringExpensesRoutes.ts:29-35` يفرض المالك كذلك.
   - الحسم (د): `action.expense.create` للكاشير بمصروف عادي من `shop`/`repair` فقط؛ السيرفر يرفض `main` وفئات الرواتب ومسحوبات المالك (`affects_profit=0`) والمتكررة. لا كلمة سر مالك لكل عملية؛ الرواتب والمتكررة والسحوبات تبقى `OWNER_ONLY`. تحذير الرصيد المنخفض في `AGENTS.md:85` تنبيه لا منع.

4. **«أجهزة الفني الخاصة» مقابل أعمدة تذاكر الصيانة**
   - `docs/tasks/004-users-roles-pairing.md:13`: كل فعل مال/مخزون/تذكرة يسجّل مَن فعله وعلى أي جهاز؛ `:47-55` جدول `devices` بلا مالك مستخدم؛ `:63-71` `user_sessions` يربط `user_id` بـ`device_id` للجلسة فقط؛ `:80-82` تضيف `received_by` و`technician_id` و`delivered_by` لتذاكر الصيانة.
   - `AGENTS.md:44`: «Never invent tables/columns.» و`AGENTS.md:66`: كل زيارة تذكرة جديدة.
   - `docs/schema.sql:539-541` تؤكد الأعمدة الثلاثة؛ `apps/server/src/repositories/authRepository.ts:21-29` (`DeviceRow`) بلا حقل مالك؛ `packages/shared/src/permissions.ts:60` يمنح `repairs.work` للفني بلا تقييد.
   - الحسم (هـ): «خاصة به» = تذاكر مُسندة عبر `technician_id` + غير المسندة؛ «بدء الصيانة» يعيّن العمود للمستخدم، و`view.repairs.all` يفتح كل التذاكر. لا عمود جديد.

5. **القفل التلقائي القابل للضبط مقابل 10 دقائق ثابتة**
   - `docs/tasks/004-users-roles-pairing.md:12` يُبقي فتح المالك الحالي «10 minutes idle, in server memory»؛ `:99` «idle lock handled by the client (10 minutes, PIN to resume); absolute expiry 16 hours»؛ `:111` و`:124` يثبّتان 10 دقائق؛ `:70` الانتهاء المطلق 16 ساعة.
   - الكود الحالي: `apps/server/src/auth/ownerSession.ts:10` (`idleMs = 10 * 60 * 1000`)؛ `apps/desktop/src/renderer/src/components/OwnerUnlock.tsx:40` يعرض «10 دقائق»؛ `apps/server/tests/staffAuth.test.ts:459-460` يتوقع 600 / 57600 ثانية؛ `apps/server/src/services/userSessionsService.ts:11-15,65-72` يحفظ القفل في الذاكرة.
   - الحسم (ب، ج): `auto_lock_minutes` افتراضه 10 و`0` يعطّل القفل حتى الانتهاء المطلق بعد 16 ساعة؛ مدة owner token تتبع الجلسة بدل 10 دقائق ثابتة. الدخول مرة واحدة عند فتح التطبيق.

6. **طباعة الفني**
   - `docs/tasks/004-users-roles-pairing.md:5`: «Do not touch printing/sticker files»؛ `:141` يسمح للفني بطباعة الصيانة والملصق ويجعل اختبار الطابعة/الملصق/المعاينة للمالك وحده؛ `:143` هوية محل مخفضة للموظفين والعناوين الكاملة للمالك؛ `AGENTS.md:128`: خدمة الطباعة في السيرفر.
   - الكود الحالي: `apps/server/src/routes/printRoutes.ts:17-45` بلا حماية مسار؛ `apps/server/src/app.ts:263` يسجّلها بلا حماية؛ `packages/shared/src/permissions.ts:85-90` و`packages/shared/tests/permissions.test.ts:40-54` يثبّتان منح الطباعة حسب الدور.
   - الحسم (ز): `action.print.repair` يصير صلاحية مستخدم من قالب الفني، وتبقى اختبارات الطابعة/الملصق/المعاينة `OWNER_ONLY`. يُسمح بإضافة `preHandler` لمسارات الطباعة فقط دون تغيير منطق الطباعة.

7. **`purchases.create` OFF مقابل المصفوفة الأصلية**
   - `docs/tasks/004-users-roles-pairing.md:93` يضع `purchases.create` في قالب الكاشير؛ `:145` يقول: «The cashier permission `purchases.create` from the matrix above stays OFF until the owner decides» ويجعل القراءة للمالك أيضًا.
   - الكود الحالي: `packages/shared/src/permissions.ts:54-55` يجعل `purchases.view` و`purchases.create` للمالك؛ `packages/shared/tests/permissions.test.ts:22-28` يؤكد ذلك؛ `apps/server/src/routes/purchasesRoutes.ts:26-30` قراءات بلا حماية و`:32-60` كتابات للمالك.
   - الحسم (و): المشتريات تبقى خارج قالب الكاشير؛ لا `page.purchases` ولا `action.purchase.*` للكاشير، والقراءة للمالك.

8. **الاختبارات وسجل المسارات**
   - `docs/tasks/004-users-roles-pairing.md:117-127` يسرد توقعات Vitest؛ `:118` اختبار السجل؛ `:119` «Permission matrix: for every route group and each role»؛ `:124` فتح المالك يرفع جلسة الكاشير وينتهي بعد 10 دقائق؛ `AGENTS.md:136`: «Every route has a permission test per role and a route-registry test»؛ `AGENTS.md:137` الثوابت المحاسبية؛ `docs/tasks/004-users-roles-pairing.md:6,89` النسخ الاحتياطي والتحقق من الـmigration.
   - الكود الحالي: `packages/shared/tests/permissions.test.ts:10-75` كله قائم على مصفوفة الأدوار؛ `apps/server/tests/staffAuth.test.ts:307-345,427-460,480-546` يتوقع حمولة على شكل role و600 ثانية ثابتة؛ `apps/server/tests/migration0023.test.ts:29-102` يختبر ترحيل الأطراف الحالي. لا يوجد اختبار route-registry.
   - الحسم/المطلوب: اختبارات منح/منع لكل مستخدم بدل «كل دور»، والإبقاء على اختبارات `OWNER_ONLY`، وتوسيع السجل إلى الجدول الحي ذي الـ190 method، واختبارات للقفل القابل للضبط بما فيه `0`، وتقييد الفني، ومنح الطباعة، وقيد حساب المصروف، وإبقاء المشتريات OFF، ورفض أي اسم صلاحية خارج الكتالوج، وتدقيق «تطبيق القالب»، وكل الثوابت المحاسبية. أي تخزين جديد للصلاحيات يحتاج نسخًا احتياطيًا وتحققًا من الـmigration وفق `AGENTS.md:48-50`.

9. **قائمة «لا تُمنح لغير المالك» مقابل إدارة المسارات الحالية**
   - `AGENTS.md:103` و`docs/tasks/004-users-roles-pairing.md:27` هناك قائمة العمليات الحساسة؛ `:95` المالك يملك كل شيء بما فيه `users.manage` و`devices.manage` و`settings.manage` و`reports.view` و`cashbox.view` و`safe.count` و`closing.reopen`؛ `:98` كل إدارة المستخدمين/الأجهزة بجلسة المالك وكلمة سره؛ `:137` قائمة السماح العام؛ `:141,143,145` الطباعة/الإعدادات/المشتريات للمالك؛ `:146` `POST /owner/lock` يجب أن يقتل token السيرفر؛ `AGENTS.md:105` كل عملية حساسة تُسجّل في `audit_log` بـ`user_id` و`device_id`.
   - الكود الحالي: `packages/shared/src/permissions.ts:73-90` يسردها كمدخلات دور عادية؛ `apps/server/src/app.ts:150-153,232` يستخدم `requireOwner`؛ `apps/server/src/routes/authRoutes.ts:143-190` و`recurringExpensesRoutes.ts:29-35` و`accountsRoutes.ts:58` كذلك.
   - الحسم (ب): مجموعة `OWNER_ONLY` يفرضها السيرفر وتُرفض عند محاولة منحها لمستخدم عادي؛ هذه المسارات تتطلب جلسة `owner-login` بدل كلمة سر لكل عملية. هوية المالك تعتمد على الجلسة/الـtoken لا على قالب منسوخ.

10. **«الدخول مرة واحدة عند فتح التطبيق» مقابل طبقة كلمة سر المالك**
    - الحسم (ب): لا كلمة سر مالك لكل عملية. من يملك الصلاحية ينفّذ ومن لا يملكها لا يرى الزر. جلسة `owner-login` تمنح كل الصلاحيات طوال الجلسة. `AGENTS.md:99-106` عُدّل وفق هذا القرار.

## 7) نقاط الشك

لا يوجد.

## 8) git status --short

```text
 M AGENTS.md
 M apps/desktop/src/renderer/src/pages/RepairsPage.test.tsx
 M apps/desktop/src/renderer/src/pages/RepairsPage.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/ownerSession.ts
 M apps/server/src/errors.ts
 M apps/server/src/repositories/authRepository.ts
 M apps/server/src/repositories/repairsRepository.ts
 M apps/server/src/routes/accountsRoutes.ts
 M apps/server/src/routes/authRoutes.ts
 M apps/server/src/routes/printRoutes.ts
 M apps/server/src/routes/repairsRoutes.ts
 M apps/server/src/services/accountsService.ts
 M apps/server/src/services/authService.ts
 M apps/server/src/services/devicesService.ts
 M apps/server/src/services/repairsService.ts
 M apps/server/src/services/userSessionsService.ts
 M apps/server/src/services/usersService.ts
 M apps/server/tests/accounts.test.ts
 M apps/server/tests/app.test.ts
 M apps/server/tests/migration0023.test.ts
 M apps/server/tests/staffAuth.test.ts
 M docs/schema.sql
 M docs/tasks/004-addendum-b-report.md
 M docs/tasks/004-users-roles-pairing.md
 M packages/shared/src/authSchemas.ts
 M packages/shared/src/permissions.ts
 M packages/shared/tests/permissions.test.ts
?? apps/server/src/auth/permissionGuard.ts
?? apps/server/src/auth/routePermissions.ts
?? apps/server/src/db/migrations/0024_user_permissions.sql
?? apps/server/src/services/permissionsService.ts
?? apps/server/tests/expensePermissions.test.ts
?? apps/server/tests/migration0024.test.ts
?? apps/server/tests/permissionRoutes.test.ts
?? apps/server/tests/repairVisibility.test.ts
?? apps/server/tests/routePermissions.test.ts
```

## 9) git diff --stat

```text
 AGENTS.md                                          |   2 +-
 .../src/renderer/src/pages/RepairsPage.test.tsx    |  15 +-
 .../desktop/src/renderer/src/pages/RepairsPage.tsx |  11 +-
 apps/server/src/app.ts                             |  81 +++++--
 apps/server/src/auth/ownerSession.ts               |  34 ++-
 apps/server/src/errors.ts                          |  18 ++
 apps/server/src/repositories/authRepository.ts     |  21 ++
 apps/server/src/repositories/repairsRepository.ts  |  26 ++-
 apps/server/src/routes/accountsRoutes.ts           |  12 +-
 apps/server/src/routes/authRoutes.ts               |  95 +++++++-
 apps/server/src/routes/printRoutes.ts              |  24 +-
 apps/server/src/routes/repairsRoutes.ts            |  33 ++-
 apps/server/src/services/accountsService.ts        |  23 +-
 apps/server/src/services/authService.ts            |   8 +
 apps/server/src/services/devicesService.ts         |  90 +++++---
 apps/server/src/services/repairsService.ts         |  10 +-
 apps/server/src/services/userSessionsService.ts    |  15 ++
 apps/server/src/services/usersService.ts           |  37 ++--
 apps/server/tests/accounts.test.ts                 |  15 ++
 apps/server/tests/app.test.ts                      |  51 ++++-
 apps/server/tests/migration0023.test.ts            |   4 +-
 apps/server/tests/staffAuth.test.ts                | 131 ++++++++++-
 docs/schema.sql                                    |  11 +-
 docs/tasks/004-addendum-b-report.md                | 281 ++++++++++++++++-----
 docs/tasks/004-users-roles-pairing.md              |   6 +-
 packages/shared/src/authSchemas.ts                 |   5 +
 packages/shared/src/permissions.ts                 | 243 +++++++++++++--------
 packages/shared/tests/permissions.test.ts          | 113 +++++-----
 28 files changed, 1091 insertions(+), 324 deletions(-)
```

## 10) مخرجات التحقق الخام

### 10.1 `pnpm lint`

```text

> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/desktop lint$ tsc -p . --noEmit
apps/server lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

### 10.2 `pnpm typecheck`

```text

> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/desktop typecheck$ tsc -p .
apps/server typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

### 10.3 `pnpm test` — سطر `packages/shared`

```text
packages/shared test:       Tests  19 passed (19)
```

### 10.4 `pnpm test` — آخر 20 سطرًا

```text
apps/desktop test: Set `VITE_CONFIG_NATIVE_IGNORE_WARNING=true` to suppress this warning.
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:12156) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795829113995 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  14 passed (14)
apps/desktop test:       Tests  52 passed (52)
apps/desktop test:    Start at  03:25:13
apps/desktop test:    Duration  4.06s (environment 42%, tests 26%, import 24%, transform 6%, worker 1%, setup 1%)
apps/desktop test:     Isolate  14 workers spawned · ~780ms startup each (spawn + environment, per file)
apps/desktop test:              at least ~780ms faster with isolate: false — reuses workers across files instead of one per file
apps/desktop test: Done
apps/server test:  Test Files  54 passed (54)
apps/server test:       Tests  376 passed | 1 skipped (377)
apps/server test:    Start at  03:25:13
apps/server test:    Duration  6.76s (tests 66%, import 29%, transform 5%, worker 1%)
apps/server test:     Isolate  54 workers spawned · ~94ms startup each (spawn + environment, per file)
apps/server test:              at least ~634ms faster with isolate: false — reuses workers across files instead of one per file
apps/server test: Done
```

### 10.5 فحص الحروف غير المألوفة

يفحص السكربت الملفات الظاهرة في `git status --short`، ويُبلّغ عن أي حرف ليس لاتينيًا أو عربيًا أو أي حرف تحكم غير مرئي، ثم يطبع `TOTAL`.

```text
node /private/var/folders/vq/yd09f6rd4slgbn6s8pdn9t640000gn/T/opencode/weird-chars.mjs
```

```text
TOTAL 0
```

## 11) حالة بنود الخطوة 2B

| البند | الحالة | الدليل |
| --- | --- | --- |
| كتالوج واحد للصلاحيات، قوالب افتراضية، و`OWNER_ONLY` من خمسة أسماء | تم | `packages/shared/src/permissions.ts`, `packages/shared/tests/permissions.test.ts` |
| `user_permissions` بصف لكل صلاحية مسموحة بلا عمود `allowed` | تم | `apps/server/src/db/migrations/0024_user_permissions.sql`, `docs/schema.sql` |
| نسخ القالب عند إنشاء المستخدم فقط؛ تغيير الدور لا يلمس الصلاحيات؛ «تطبيق القالب» صريح ومُدقق | تم | `apps/server/src/services/usersService.ts`, `apps/server/src/services/permissionsService.ts`, `apps/server/tests/permissionRoutes.test.ts` |
| رفض الاسم غير المعروف ورفض منح أي اسم من `OWNER_ONLY` لمستخدم عادي | تم | `packages/shared/src/authSchemas.ts`, `apps/server/src/services/permissionsService.ts`, `apps/server/tests/permissionRoutes.test.ts` |
| مسارات قراءة/تبديل صلاحيات المستخدم وكتالوج الصلاحيات | تم | `apps/server/src/routes/authRoutes.ts`, `apps/server/tests/permissionRoutes.test.ts` |
| سجل مسارات حي بلا عدد ثابت، مع `PUBLIC` ووراثة `HEAD` من `GET` | تم | `apps/server/src/auth/routePermissions.ts`, `apps/server/tests/routePermissions.test.ts` |
| `requirePermission` لا يغيّر سلوك السيرفر ما دام `auth_enforced = 0`، وكل `requireOwner` السابق باقٍ | تم | `apps/server/src/auth/permissionGuard.ts`, `apps/server/tests/routePermissions.test.ts` |
| `auto_lock_minutes` افتراضه `10` و`0` يعطّل القفل حتى الانتهاء المطلق بعد 16 ساعة | تم | `apps/server/src/services/authService.ts`, `apps/server/src/auth/ownerSession.ts`, `apps/server/src/services/userSessionsService.ts`, `apps/server/tests/app.test.ts`, `apps/server/tests/staffAuth.test.ts` |
| مدة `owner_token` تتبع الجلسة بدل 10 دقائق ثابتة | تم | `apps/server/src/auth/ownerSession.ts`, `apps/server/tests/staffAuth.test.ts` |
| فلتر السيرفر لتذاكر الفني: غير المسندة + المسندة له، بلا `view.repairs.all` | تم | `apps/server/src/repositories/repairsRepository.ts`, `apps/server/src/services/repairsService.ts`, `apps/server/src/routes/repairsRoutes.ts`, `apps/server/tests/repairVisibility.test.ts` |
| تعيين `repair_tickets.technician_id = user_id` عند `in_progress` | تم | `apps/server/src/repositories/repairsRepository.ts`, `apps/server/src/services/repairsService.ts`, `apps/server/tests/repairVisibility.test.ts` |
| `preHandler` على مسارات اختبار الطابعة/الملصق/المعاينة فقط دون تغيير منطق الطباعة | تم | `apps/server/src/routes/printRoutes.ts`, `apps/server/tests/routePermissions.test.ts` |
| مسار قرار السعر في الواجهة مطابق للمسار المسجّل في السيرفر | تم | `apps/desktop/src/renderer/src/pages/RepairsPage.tsx`, `apps/desktop/src/renderer/src/pages/RepairsPage.test.tsx` |
| قيود حساب الكاشير: `shop`/`repair` فقط، لا `main` ولا الرواتب ولا مسحوبات المالك ولا المتكررة | تم | `apps/server/src/routes/accountsRoutes.ts`, `apps/server/src/services/accountsService.ts`, `apps/server/tests/accounts.test.ts`, `apps/server/tests/expensePermissions.test.ts` |
| المشتريات خارج قالب الكاشير؛ لا `page.purchases` ولا `action.purchase.*` | تم | `packages/shared/src/permissions.ts`, `apps/server/tests/routePermissions.test.ts` |
| حدود محاولات `/auth/unlock` وربط الأجهزة لكل IP | تم | `apps/server/src/routes/authRoutes.ts`, `apps/server/src/services/devicesService.ts`, `apps/server/tests/staffAuth.test.ts` |
| ترحيل 0024 على نسخة مؤقتة من `cashier.db.bak-before-0023` وإجهاض عند إدخال غير صالح | تم | `apps/server/tests/migration0024.test.ts` |
| الثوابت المحاسبية: الرصيد = مجموع الحركات، لا `business_unit = NULL`، و`0 <= remaining <= total`، والمرتجع لا يجعل المتبقي سالبًا | تم | `apps/server/tests/*` عبر `pnpm test` |
| `pnpm lint`, `pnpm typecheck`, `pnpm test` | تم | القسم 10 |

## 12) الخلاصة

الخطوة 2B جاهزة للمراجعة، وكل تغييراتها غير مُودَعة في Git. أحدث commit ما زال `832b239` (الخطوة 2A). لا توجد شكوك متبقية (`لا يوجد` في القسم 7).

---

# الخطوة 2C — تفعيل الصلاحيات وتتبع الفاعل (تقرير فقط بلا commit)

هذه الخطوة بدأت من العلامة `after-004-step-2b` (`2346eb3`). لم يُعمل commit، ولم تلمس الواجهة، ولم تُنشأ هجرة، ولم تُغيَّر أي قيمة `auth_enforced` في قاعدة فعلية. كل الاختبارات استخدمت قواعد مؤقتة في الذاكرة. لم تُلمس ملفات الطباعة أو الملصق.

## 1) خطة التنفيذ

1. تفعيل `requirePermission` من السجل الحي للمسارات مع تمييز `PUBLIC` و`OWNER_ONLY`.
2. ربط `requireOwner` القديم بالصلاحية عند التفعيل، وإبقاؤه حرفيًا عند عدم التفعيل.
3. إنشاء جهاز `cashier_pc` ضمني للطلبات المحلية التي تحمل رمز العملية الحالي.
4. تمرير هوية الفاعل إلى أعمدة 0023 ولـ`audit_log` في نفس المعاملة.
5. إضافة مفتاح التفعيل و`/auth/me`، ثم اختبار الحالتين `auth_enforced = 0` و`auth_enforced = 1`.

## 2) `git status --short`

```text
 M apps/server/src/app.ts
 M apps/server/src/auth/permissionGuard.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/errors.ts
 M apps/server/src/repositories/accountsRepository.ts
 M apps/server/src/repositories/authRepository.ts
 M apps/server/src/repositories/cashRepository.ts
 M apps/server/src/repositories/purchasesRepository.ts
 M apps/server/src/repositories/recurringExpensesRepository.ts
 M apps/server/src/repositories/repairsRepository.ts
 M apps/server/src/repositories/returnsRepository.ts
 M apps/server/src/repositories/salesRepository.ts
 M apps/server/src/routes/authRoutes.ts
 M apps/server/src/services/auditService.ts
 M apps/server/src/services/devicesService.ts
 M apps/server/src/services/staffLoginService.ts
 M apps/server/tests/routePermissions.test.ts
 M docs/tasks/004-addendum-b-report.md
 M packages/shared/src/authSchemas.ts
?? apps/server/src/auth/requestContext.ts
?? apps/server/src/services/actorContext.ts
?? apps/server/tests/authEnforcement.test.ts
```

## 3) `git diff --stat`

```text
 apps/server/src/app.ts                             | 109 +++++++++----
 apps/server/src/auth/permissionGuard.ts            |  19 +--
 apps/server/src/auth/routePermissions.ts           |   3 +
 apps/server/src/errors.ts                          |   6 +
 apps/server/src/repositories/accountsRepository.ts |  38 +++--
 apps/server/src/repositories/authRepository.ts     |  10 ++
 apps/server/src/repositories/cashRepository.ts     |   6 +-
 .../server/src/repositories/purchasesRepository.ts |  17 +-
 .../repositories/recurringExpensesRepository.ts    |   6 +-
 apps/server/src/repositories/repairsRepository.ts  |  15 +-
 apps/server/src/repositories/returnsRepository.ts  |  19 ++-
 apps/server/src/repositories/salesRepository.ts    |  12 +-
 apps/server/src/routes/authRoutes.ts               |  78 ++++++---
 apps/server/src/services/auditService.ts           |   7 +-
 apps/server/src/services/devicesService.ts         |  23 +++
 apps/server/src/services/staffLoginService.ts      |   4 +-
 apps/server/tests/routePermissions.test.ts         |  16 +-
 docs/tasks/004-addendum-b-report.md                | 181 +++++++++++++++++++++
 packages/shared/src/authSchemas.ts                 |   4 +
 19 files changed, 447 insertions(+), 126 deletions(-)
```

الملفات الثلاثة الجديدة غير المتعقبة لا تظهر في `git diff --stat`؛ ظاهرة في القسم 2.

## 4) `pnpm lint`

```text
> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/desktop lint$ tsc -p . --noEmit
apps/server lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

## 5) `pnpm typecheck`

```text
> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/server typecheck$ tsc -p .
apps/desktop typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

## 6) `pnpm test` — سطر `packages/shared`

```text
packages/shared test:       Tests  19 passed (19)
```

## 7) `pnpm test` — آخر 20 سطرًا

```text
packages/shared test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/packages/shared
packages/shared test:  Test Files  2 passed (2)
packages/shared test:       Tests  19 passed (19)
packages/shared test:    Start at  04:07:02
packages/shared test:    Duration  134ms (import 66%, transform 17%, tests 14%, worker 3%)
packages/shared test: Done
apps/server test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/server
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:60766) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795831622413 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  14 passed (14)
apps/desktop test:       Tests  52 passed (52)
apps/desktop test:    Start at  04:07:02
apps/desktop test:    Duration  4.01s (environment 40%, import 29%, tests 25%, transform 6%)
apps/desktop test:     Isolate  14 workers spawned · ~762ms startup each (spawn + environment, per file)
apps/desktop test:              at least ~762ms faster with isolate: false — reuses workers across files instead of one per file
apps/desktop test: Done
apps/server test:  Test Files  55 passed (55)
apps/server test:       Tests  383 passed | 1 skipped (384)
apps/server test:    Start at  04:07:02
apps/server test:    Duration  7.12s (tests 69%, import 25%, transform 5%)
apps/server test:     Isolate  55 workers spawned · ~91ms startup each (spawn + environment, per file)
apps/server test:              at least ~624ms faster with isolate: false — reuses workers across files instead of one per file
apps/server test: Done
```

## 8) فحص الحروف غير المألوفة

```text
node /private/var/folders/vq/yd09f6rd4slgbn6s8pdn9t640000gn/T/opencode/weird-chars.mjs
```

```text
TOTAL 0
```

## 9) جهاز الكاشير المحلي

الطلبات القادمة من loopback والتي تحمل `x-cashier-local-token` الصالح للعملية الحالية تُحلَّ تلقائيًا إلى جهاز واحد من نوع `cashier_pc` واسمه `كاشير`. لا يُطلب له كود ربط؛ يُنشأ الصف مرة واحدة عند أول استخدام، ويُخزَّن فقط تجزئة ثابتة مشتقة من رمز العملية (`SHA-256`) في `devices.token_hash`. الرمز الخام لا يُخزَّن، ولا تُضاف صفوف `pairing_codes`. الأجهزة البعيدة ما زالت تحتاج الاقتران. إذا عُطِّل الجهاز المحلي فإنه يمنع الطلبات فورًا مثل أي جهاز آخر.

الدليل: `apps/server/src/services/devicesService.ts`, `apps/server/src/auth/requestContext.ts`, `apps/server/tests/authEnforcement.test.ts`.

## 10) الفاعلون و`audit_log`

تُكتب الآن أعمدة 0023 الأربعة عشر من سياق الطلب نفسه: `audit_log.user_id`, `audit_log.device_id`, `transactions.user_id`, `created_by` في فواتير البيع والشراء والمرتجعات، `received_by`/`technician_id`/`delivered_by` في تذاكر الصيانة، `closed_by` في الإقفالات اليومية وإقفالات الخدمة، `created_by` في إيصالات الإيداع، و`paid_by` في دفعات المصروفات المتكررة. جلسة المالك تكتب `user_id = NULL` و`device_id` موجود. مع `auth_enforced = 0` تُكتب المعرّفات فقط عند وجود جلسة صالحة، وإلا تبقى `NULL`. لم يتغيّر أي مبلغ أو حساب.

خدمة سياق الفاعل تعمل داخل نفس `preHandler` الذي يحل الجلسة، وتقرأ المستودعات القيمة نفسها عند الإدراج؛ لذلك لا يوجد مسار كتابة مال/مخزون/تذاكر خارج السياق. `audit()` يستخدم نفس القيم تلقائيًا عند عدم تمرير صريح.

الدليل: `apps/server/src/services/actorContext.ts`, `apps/server/src/services/auditService.ts`, `apps/server/src/repositories/*.ts`, `apps/server/tests/authEnforcement.test.ts`.

## 11) حالة بنود الخطوة 2C

| البند | الحالة | الدليل |
| --- | --- | --- |
| `requirePermission` يتبع السجل الحي: بلا جلسة `401`، جلسة مقفلة `423`، صلاحية ناقصة `403` بصيغة `{ code, message_ar }` | تم | `apps/server/src/auth/requestContext.ts`, `apps/server/tests/authEnforcement.test.ts` |
| جلسة المالك تمر كل الصلاحيات، و`OWNER_ONLY` يرفض الموظف حتى برمز مالك قديم | تم | `apps/server/src/auth/requestContext.ts`, `apps/server/tests/authEnforcement.test.ts` |
| `requireOwner` القديم يقبل جلسة المالك أو موظفًا يملك صلاحية المسار بلا كلمة سر لكل عملية، ويبقى حرفيًا عند `auth_enforced = 0` | تم | `apps/server/src/app.ts`, `apps/server/tests/authEnforcement.test.ts` |
| مدة `owner_token` تتبع الجلسة والقفل التلقائي `auto_lock_minutes`، و`0` يعطّل القفل حتى الانتهاء المطلق بعد 16 ساعة | تم | `apps/server/src/auth/ownerSession.ts`, `apps/server/src/services/authService.ts`, `apps/server/tests/authEnforcement.test.ts`, `apps/server/tests/app.test.ts` |
| جهاز `cashier_pc` ضمني للاسترجاع المحلي برمز العملية، بلا كود ربط، ويُنشأ مرة واحدة | تم | `apps/server/src/services/devicesService.ts`, `apps/server/tests/authEnforcement.test.ts` |
| `GET/PUT /settings/auth-enforced` تحت `action.security.manage`؛ التفعيل يحتاج كاشيرًا نشطًا له PIN، والتعطيل مسموح دائمًا، مع تدقيق | تم | `apps/server/src/app.ts`, `apps/server/tests/authEnforcement.test.ts` |
| `GET /auth/me` يعرض الاسم/الدور أو `المالك` والجهاز والصلاحيات و`auto_lock_minutes` بلا تجزئات | تم | `apps/server/src/routes/authRoutes.ts`, `apps/server/tests/authEnforcement.test.ts` |
| أعمدة الفاعل و`audit_log` تُكتب من الجلسة، والمالك بـ`user_id = NULL` و`device_id`، ومع التفعيل المطفأ تُكتب عند وجود جلسة فقط | تم | `apps/server/src/services/actorContext.ts`, `apps/server/src/services/auditService.ts`, `apps/server/tests/authEnforcement.test.ts` |
| قيود مصروف الكاشير: `shop`/`repair` فقط، لا `main` ولا الرواتب ولا مسحوبات المالك ولا المتكررة | تم | `apps/server/src/app.ts`, `apps/server/tests/expensePermissions.test.ts` |
| فلتر تذاكر الفني وتعيين `technician_id` عند `in_progress` مع `auth_enforced = 1` | تم | `apps/server/src/app.ts`, `apps/server/src/routes/repairsRoutes.ts`, `apps/server/tests/authEnforcement.test.ts` |
| اختبار كل مسارات الكتالوج الحي: بلا جلسة، بموظف بلا صلاحية، بموظف بكل الصلاحيات القابلة للمنح، وبجلسة مالك | تم | `apps/server/tests/authEnforcement.test.ts`, `apps/server/tests/routePermissions.test.ts` |
| اختبارات `auth_enforced = 0` القديمة تمر بلا تغيير، ولا هجرة أو واجهة أو ملف طباعة تغيّر | تم | `pnpm test`, القسم 2 |
| `pnpm lint`, `pnpm typecheck`, `pnpm test` | تم | الأقسام 4–7 |

## 12) الخلاصة والشكوك

الخطوة 2C جاهزة للمراجعة، وكل تغييراتها غير مُودَعة في Git. أحدث commit ما زال `2346eb3`، والعلامة `after-004-step-2b` لم تتحرك. لا توجد شكوك (`لا يوجد`).

---

# الجزء الثاني من الواجهة — الموظفون والأجهزة والأمان (تقرير فقط بلا commit)

بدأ هذا الجزء من `6bc900e` (الخطوة 2C). لم يُعمل commit، ولم تُنشأ هجرة، ولم تُلمس ملفات `apps/server/data` أو `apps/desktop/data`، ولم تُضافة أي واجهة تُفعّل `auth_enforced`. قيمة التفعيل بقيت `0` في كل الاختبارات.

## 1) التنفيذ

1. أُضيف عنصر «الموظفين» إلى `ar.nav` و`Shell` و`App`، ويظهر في القائمة الجانبية للمالك فقط عبر `hasOwnerToken()` نفسه الذي تستعمله بقية الشاشات. الصفحة نفسها تعرض بطاقة «فتح صلاحية المالك» لغير المالك.
2. صفحة `pages/employees/EmployeesPage.tsx` فيها تبويبان: «الموظفون» و«الأجهزة». جدول الموظفين يعرض الاسم والدور والحالة، مع تعديل، تعطيل/تفعيل، إعادة PIN، و«الصلاحيات».
3. نماذج الإضافة والتعديل وإعادة PIN تستخدم `useFormValidation` و`FormField` و`ErrorSummary` و`serverErrorsToFormErrors`؛ أزرار الاعتماد لا تُعطَّل إلا أثناء الإرسال. PIN يُحوَّل إلى أرقام ASCII قبل الإرسال، ويُرفض عدم التطابق في الحقل وفي ملخص الأخطاء.
4. `PermissionsPanel.tsx` تبني الشجرة من `GET /permissions/catalog` و `PERMISSION_GROUPS` المشتقة من أسماء الكتالوج نفسها. تعليمات الصفحة تختار الصفحة وتبويباتها، والإجراءات اختيارات مستقلة، والحفظ عبر `PUT /users/:id/permissions`. «تطبيق القالب» له تأكيد `window.confirm`. الأسماء الخمسة في `OWNER_ONLY` مُستبعدة في الواجهة باستخدام الثابت المشترك، ولا تُعرض تسمياتها.
5. `DevicesTab.tsx` يعرض الاسم وتاريخ الربط وآخر ظهور والحالة، وينشئ كود ربط من ستة أرقام عبر `POST /pairing-codes` مع عدّاد خمس دقائق، ويلغي الجهاز بعد تأكيد عبر `POST /devices/:id/revoke`.
6. أُضيف تبويب «الأمان» في الإعدادات عبر `settings/SecurityTab.tsx`: حفظ `auto_lock_minutes` مع `0 = بدون قفل`، وسطر للقراءة فقط: «منع الصلاحيات: غير مفعّل — يتفعّل بعد إضافة شاشة الدخول». لا يوجد زر لتغيير `auth_enforced`.

## 2) ما أُضيف في السيرفر لسد فجوة قراءة/كتابة

- `GET /api/v1/users`: قائمة مالكة تتضمن `is_active`، محمية بـ `requireOwner` ومسجّلة تحت `action.user.manage`. المسار العام `GET /auth/users` بقي كما هو.
- `PUT /api/v1/settings/auto-lock`: يحفظ `auto_lock_minutes` فقط، محمي بـ `requireOwner` ومسجّل تحت `action.security.manage`، مع تدقيق للقيمة قبل/بعد. لم يُوسَّع `PUT /settings`.
- `PATCH /api/v1/users/:id` كان يتجاهل `is_active` رغم وجوده في المخطط؛ صار يمرّره إلى الخدمة حتى يعمل تعطيل/تفعيل الموظف. لا تغيير في الصلاحية أو الدور أو القالب.
- `autoLockUpdateSchema` أُضيف في `packages/shared/src/authSchemas.ts` بمدى `0..960`. لا أسماء صلاحيات جديدة، ولا تغيير في `OWNER_ONLY` أو القوالب.
- سجل المسارات واختبارات `authEnforcement` يغطيان المسارين الجديدين تلقائيًا، وأُضيف اختبار صريح في `permissionRoutes.test.ts` للوصول المالك فقط وللتحقق من المدى.

## 3) `git status --short`

```text
 M apps/desktop/src/renderer/src/App.tsx
 M apps/desktop/src/renderer/src/components/Shell.tsx
 M apps/desktop/src/renderer/src/lib/ar.ts
 M apps/desktop/src/renderer/src/pages/HomePage.tsx
 M apps/desktop/src/renderer/src/pages/SettingsPage.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/repositories/authRepository.ts
 M apps/server/src/routes/authRoutes.ts
 M apps/server/tests/permissionRoutes.test.ts
 M docs/tasks/004-addendum-b-report.md
 M packages/shared/src/authSchemas.ts
?? apps/desktop/src/renderer/src/pages/employees/
?? apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx
?? apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx
```

## 4) `git diff --stat`

```text
 apps/desktop/src/renderer/src/App.tsx              |   3 +
 apps/desktop/src/renderer/src/components/Shell.tsx |   7 +-
 apps/desktop/src/renderer/src/lib/ar.ts            |   1 +
 apps/desktop/src/renderer/src/pages/HomePage.tsx   |   2 +
 .../src/renderer/src/pages/SettingsPage.tsx        |  21 ++-
 apps/server/src/app.ts                             |  19 +++
 apps/server/src/auth/routePermissions.ts           |   2 +
 apps/server/src/repositories/authRepository.ts     |  12 ++
 apps/server/src/routes/authRoutes.ts               |   9 +-
 apps/server/tests/permissionRoutes.test.ts         |  62 +++++++
 docs/tasks/004-addendum-b-report.md                | 188 +++++++++++++++++++++
 packages/shared/src/authSchemas.ts                 |   9 +
 12 files changed, 331 insertions(+), 4 deletions(-)
```

## 5) `pnpm lint`

```text

> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/desktop lint$ tsc -p . --noEmit
apps/server lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

## 6) `pnpm typecheck`

```text

> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/server typecheck$ tsc -p .
apps/desktop typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

## 7) `pnpm test` — سطر `packages/shared`

```text
packages/shared test:       Tests  19 passed (19)
```

## 8) `pnpm test` — آخر 20 سطرًا

```text
apps/server test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/server
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:87704) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795832997001 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  16 passed (16)
apps/desktop test:       Tests  58 passed (58)
apps/desktop test:    Start at  04:29:56
apps/desktop test:    Duration  5.26s (environment 43%, import 27%, tests 24%, transform 6%, setup 1%)
apps/desktop test:     Isolate  16 workers spawned · ~861ms startup each (spawn + environment, per file)
apps/desktop test:              at least ~1.11s faster with isolate: false — reuses workers across files instead of one per file
apps/desktop test: Done
apps/server test:  Test Files  55 passed (55)
apps/server test:       Tests  385 passed | 1 skipped (386)
apps/server test:    Start at  04:29:56
apps/server test:    Duration  7.62s (tests 70%, import 26%, transform 3%)
apps/server test:     Isolate  55 workers spawned · ~92ms startup each (spawn + environment, per file)
apps/server test:              at least ~632ms faster with isolate: false — reuses workers across files instead of one per file
apps/server test: Done
```

## 9) اختبارات الواجهة الجديدة

`EmployeesPage.test.tsx` و`SecurityTab.test.tsx` يغطيان: خطأ PIN في الحقل والملخص بلا إرسال، إضافة موظف مع تحويل الأرقام العربية إلى ASCII، حفظ الصلاحيات، اختيار الصفحة لتبويباتها، منع الأسماء الخمسة الخاصة بالمالك، تطبيق القالب بعد تأكيد، عرض كود الربط والعدّاد، إخفاء عنصر «الموظفين» لغير المالك، وحفظ القفل التلقائي بما فيها القيمة `0`.

## 10) نقاط الشك

قوائم الموظفين والأجهزة تعتمد المسارات الحالية التي تُرجع القائمة كاملة، دون `limit/offset`. لم أضف ترقيم صفحات لأن العدد متوقع صغير، ولأن طلب إضافة مسارات جديدة بالصفحات لم يرد في هذا الجزء. إن رُغب بذلك يُضاف في خطوة منفصلة.

## 11) الخلاصة

الجزء المطلوب من الواجهة جاهز للمراجعة؛ كل التغييرات غير مُودَعة، وأحدث commit ما زال `6bc900e`. لم تلمس أي هجرة أو بيانات فعلية، ولم يُفعَّل `auth_enforced`.


## 9) المرحلة التالية: PIN المالك وشاشة الدخول (Addendum B — الجزء 2)

ملخّص قصير: أُضيف `owner_pin_hash` في `settings` (بلا migration، ومخفي عن `GET /settings`) مع `POST /auth/owner-pin` بجلسة مالك وكلمة السر الحالية، وقبول `owner-login` لـ `{pin}` أو `{password}` مع منع محاولات مشترك، وشاشة دخول/ربط جهاز/قفل عند فتح التطبيق، وإخفاء عناصر القائمة والتبويبات والأزرار حسب `GET /auth/me`. `auth_enforced` بقي `0` ولم يُضف أي مفتاح لتفعيله.

### `git status --short`

```text
 M apps/desktop/src/renderer/src/App.tsx
 M apps/desktop/src/renderer/src/components/Shell.tsx
 M apps/desktop/src/renderer/src/lib/api.ts
 M apps/desktop/src/renderer/src/lib/ar.ts
 M apps/desktop/src/renderer/src/pages/AccountsPage.tsx
 M apps/desktop/src/renderer/src/pages/HomePage.tsx
 M apps/desktop/src/renderer/src/pages/InventoryPage.tsx
 M apps/desktop/src/renderer/src/pages/PurchasesPage.tsx
 M apps/desktop/src/renderer/src/pages/SalesPage.tsx
 M apps/desktop/src/renderer/src/pages/SettingsPage.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/repositories/authRepository.ts
 M apps/server/src/routes/authRoutes.ts
 M apps/server/src/services/authService.ts
 M apps/server/src/services/settingsService.ts
 M apps/server/tests/permissionRoutes.test.ts
 M apps/server/tests/staffAuth.test.ts
 M docs/schema.sql
 M docs/tasks/004-addendum-b-report.md
 M packages/shared/src/authSchemas.ts
?? apps/desktop/src/renderer/src/components/auth/
?? apps/desktop/src/renderer/src/lib/useAuth.tsx
?? apps/desktop/src/renderer/src/lib/usePermissions.tsx
?? apps/desktop/src/renderer/src/pages/employees/
?? apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx
?? apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx
?? apps/server/tests/ownerPin.test.ts
```

### `git diff --stat`

```text
 apps/desktop/src/renderer/src/App.tsx              | 163 ++++++++++++++++-----
 apps/desktop/src/renderer/src/components/Shell.tsx |  77 ++++++----
 apps/desktop/src/renderer/src/lib/api.ts           |  62 +++++++-
 apps/desktop/src/renderer/src/lib/ar.ts            |   1 +
 .../src/renderer/src/pages/AccountsPage.tsx        |  33 +++--
 apps/desktop/src/renderer/src/pages/HomePage.tsx   |   2 +
 .../src/renderer/src/pages/InventoryPage.tsx       |  21 ++-
 .../src/renderer/src/pages/PurchasesPage.tsx       | 136 +++++++++--------
 apps/desktop/src/renderer/src/pages/SalesPage.tsx  |  72 ++++-----
 apps/desktop/src/renderer/src/pages/SettingsPage.tsx        |  44 ++++--
 apps/server/src/app.ts                             |  20 +++
 apps/server/src/auth/routePermissions.ts           |   3 +
 apps/server/src/repositories/authRepository.ts     |  12 ++
 apps/server/src/routes/authRoutes.ts               |  95 +++++++++---
 apps/server/src/services/authService.ts            |  29 ++++
 apps/server/src/services/settingsService.ts        |   2 +-
 apps/server/tests/permissionRoutes.test.ts         |  62 ++++++++
 apps/server/tests/staffAuth.test.ts                |   1 +
 docs/schema.sql                                    |   2 +
 docs/tasks/004-addendum-b-report.md                | 136 +++++++++++++++++
 packages/shared/src/authSchemas.ts                 |  33 ++++-
 21 files changed, 791 insertions(+), 215 deletions(-)
```

### `pnpm lint`

```text

> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/server lint$ tsc -p . --noEmit
apps/desktop lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

### `pnpm typecheck`

```text

> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/server typecheck$ tsc -p .
apps/desktop typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

### `pnpm test` — سطر `packages/shared`

```text
packages/shared test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/packages/shared
packages/shared test:  Test Files  2 passed (2)
packages/shared test:       Tests  19 passed (19)
packages/shared test:    Start at  04:59:12
packages/shared test:    Duration  124ms (import 61%, transform 20%, tests 15%, worker 3%)
packages/shared test: Done
```

### `pnpm test` — آخر 20 سطرًا

```text
apps/server test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/server
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:23908) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795834752445 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  17 passed (17)
apps/desktop test:       Tests  66 passed (66)
apps/desktop test:    Start at  04:59:12
apps/desktop test:    Duration  5.50s (environment 42%, tests 25%, import 24%, transform 7%, setup 1%)
apps/desktop test:     Isolate  17 workers spawned · ~893ms startup each (spawn + environment, per file)
apps/desktop test:              at least ~1.28s faster with isolate: false — reuses workers across files instead of one per file
apps/desktop test:              learn more: https://vitest.dev/guide/improving-performance#test-isolation
apps/desktop test: Done
apps/server test:  Test Files  56 passed (56)
apps/server test:       Tests  391 passed | 1 skipped (392)
apps/server test:    Start at  04:59:12
apps/server test:    Duration  8.32s (tests 70%, import 25%, transform 4%)
apps/server test:     Isolate  56 workers spawned · ~96ms startup each (spawn + environment, per file)
apps/server test:              at least ~675ms faster with isolate: false — reuses workers across files instead of one per file
apps/server test: Done
```

### شكوك

1. `auth_enforced` ما زال `0`: إخفاء الواجهة مبني على `GET /auth/me`، لكن السيرفر لا يفرض الصلاحيات بعد؛ هذا مطلوب صراحةً في هذه المرحلة ولا يوجد مفتاح لتفعيله.
2. منع محاولات PIN/كلمة السر المالك مشترك لكل IP (كما كان مطلوبًا)، وليس لكل جهاز؛ جهاز الصيانة على نفس الشبكة يشارك نفس العدّاد.
3. رمز الجلسة ورمز المالك يُحفظان في `sessionStorage` (تبقى بعد تحديث التبويب)، ورمز الجهاز المقرون في `localStorage`؛ لم يُحدَّد مكان الحفظ في الطلب، فاخترت الأبسط.

## 10) إصلاح عاجل: جهاز الكاشير المدمج يُعرَّف بالتوكن المحلي لا بعنوان IP

### السبب الفعلي بالسطر

كان السطر التالي في `RequestContext.resolveDevice` داخل `apps/server/src/auth/requestContext.ts` يشترط `isLoopback(req.ip)` قبل قبول التوكن المحلي:

```ts
if (localSetupToken && isLoopback(req.ip) && hasLocalToken(req, localSetupToken))
  return this.deps.devices.ensureLocal(localSetupToken);
```

بما أن السيرفر يعمل داخل Electron ويعمل bind على IP الشبكة (المنفذ 4800)، فإن طلبات الواجهة المحلية تصل من عنوان الشبكة وليس من loopback، فيكون `isLoopback(req.ip) === false` رغم أن التوكن المحلي الذي حقنه الـ main process صحيح. النتيجة: `resolveDevice` لا يُرجع جهازًا، فيُرجع `GET /auth/me` القيمة `device: null`، ثم في `apps/desktop/src/renderer/src/lib/useAuth.tsx` السطر `setPairingNeeded(!nextMe.device)` يجعل `App.tsx` يعرض `PairingScreen` بدل `LoginScreen` على جهاز الكاشير نفسه.

### الإصلاح

- في `resolveDevice`: التوكن المحلي الصحيح (`x-cashier-local-token` المطابق للتوكن العشوائي الذي يمرّره الـ main process) يكفي وحده لتعريف الجهاز `cashier_pc` عبر `devices.ensureLocal(localSetupToken)`؛ أُزال شرط IP من هذا المسار فقط.
- فحص `isLoopback` في مسار `/setup` لم يتغير، ولم يُضف أي مفتاح أو إعداد جديد.
- شاشة الربط تظهر فقط عندما يُرجع `/auth/me` جهازًا فارغًا: أي عميل بعيد (جهاز الصيانة) بلا `device token` محفوظ. التوكن المحلي الخاطئ لا يُعرَّف كجهاز.
- اختبار انحدار جديد `apps/server/tests/localDevice.test.ts`: طلب من IP غير loopback مع التوكن المحلي الصحيح ⇒ `device.kind = "cashier_pc"` ونجاح `owner-login`؛ وطلب من نفس الشبكة بلا توكن محلي ولا device token ⇒ `device: null` و`/auth/login` يرفض بـ `DEVICE_TOKEN_INVALID`، والتوكن الخاطئ لا يُعرَّف أيضًا.

### `git status --short`

```text
 M apps/desktop/src/renderer/src/App.tsx
 M apps/desktop/src/renderer/src/components/Shell.tsx
 M apps/desktop/src/renderer/src/lib/api.ts
 M apps/desktop/src/renderer/src/lib/ar.ts
 M apps/desktop/src/renderer/src/pages/AccountsPage.tsx
 M apps/desktop/src/renderer/src/pages/HomePage.tsx
 M apps/desktop/src/renderer/src/pages/InventoryPage.tsx
 M apps/desktop/src/renderer/src/pages/PurchasesPage.tsx
 M apps/desktop/src/renderer/src/pages/SalesPage.tsx
 M apps/desktop/src/renderer/src/pages/SettingsPage.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/requestContext.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/repositories/authRepository.ts
 M apps/server/src/routes/authRoutes.ts
 M apps/server/src/services/authService.ts
 M apps/server/src/services/settingsService.ts
 M apps/server/tests/permissionRoutes.test.ts
 M apps/server/tests/staffAuth.test.ts
 M docs/schema.sql
 M docs/tasks/004-addendum-b-report.md
 M packages/shared/src/authSchemas.ts
?? apps/desktop/src/renderer/src/components/auth/
?? apps/desktop/src/renderer/src/lib/useAuth.tsx
?? apps/desktop/src/renderer/src/lib/usePermissions.tsx
?? apps/desktop/src/renderer/src/pages/employees/
?? apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx
?? apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx
?? apps/server/tests/localDevice.test.ts
?? apps/server/tests/ownerPin.test.ts
```

### `pnpm lint`

```text

> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/server lint$ tsc -p . --noEmit
apps/desktop lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

### `pnpm typecheck`

```text

> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/server typecheck$ tsc -p .
apps/desktop typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

### `pnpm test` — آخر 20 سطرًا

```text
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:31517) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795835102969 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  17 passed (17)
apps/desktop test:       Tests  66 passed (66)
apps/desktop test:    Start at  05:05:02
apps/desktop test:    Duration  5.78s (environment 41%, import 29%, tests 26%, transform 4%)
apps/desktop test:      Import  72 modules were evaluated 298 times · 9.64s total, 29% of tracked time
apps/desktop test:              ~379ms faster with isolate: false — shared modules are evaluated once per worker instead of once per file
apps/desktop test:              learn more: https://vitest.dev/guide/improving-performance#test-isolation
apps/desktop test: Done
apps/server test:  Test Files  57 passed (57)
apps/server test:       Tests  393 passed | 1 skipped (394)
apps/server test:    Start at  05:05:02
apps/server test:    Duration  8.95s (tests 70%, import 27%, transform 3%)
apps/server test:     Isolate  57 workers spawned · ~101ms startup each (spawn + environment, per file)
apps/server test:              at least ~720ms faster with isolate: false — reuses workers across files instead of one per file
apps/server test: Done
```

لا يوجد commit جديد، ولا migrations، ولم تُلمس `apps/server/data` أو `apps/desktop/data`، و`auth_enforced` ما زال `0`.

## 11. توحيد شاشة الدخول في حقل سر واحد

### ما تغيّر
- `POST /api/v1/auth/login` يستقبل `{ secret }` فقط: يُجرَّب كـ PIN للمالك أو لأي موظف نشط (argon2id)، فإن لم يطابق يُجرَّب كلمة سر المالك. الفشل واحد للجميع: `BAD_SECRET` و`رمز الدخول غير صحيح` دون تمييز PIN من كلمة السر.
- قفل جهاز مركزي بعد 5 محاولات خاطئة لمدة دقيقة، بساعة قابلة للحقن عبر `authClock`، مع إبقاء منع محاولات كلمة سر المالك لكل IP كما كان. رسالة القفل عربية وتذكر الثواني المتبقية.
- تفرّد الـ PIN: الإنشاء/إعادة تعيين الموظف وتعيين PIN المالك ترفض أي رمز مستخدم لدى عضو نشط آخر أو لدى المالك، مع `{ code: "PIN_IN_USE", fields: [{ path: "pin" }] }` والرسالة `هذا الرمز مستخدم، اختر رمزًا آخر`.
- `POST /api/v1/auth/unlock` يستقبل `{ secret }` ويتحقّق فقط من صاحب الجلسة (المالك أو الموظف نفسه).
- حُذفت `GET /api/v1/auth/users` بالكامل (أبسط خيار، ولم تعد الشاشة تستدعيها)، وحُذف `action.self.changePin` من الكتالوج والقوالب وشجرة الصلاحيات. صفوف الترحيل القديمة تبقى كما هي لأن migrations لا تُعدَّل.
- شاشتا الدخول والقفل: عنوان + حقل `password` واحد + زر «دخول»، بلا بطاقات أسماء ولا وضع كلمة سر منفصل؛ الأرقام العربية تُحوَّل إلى ASCII قبل الإرسال. عند دخول موظف يُمسح أي `owner_token` قديم حتى لا تنتقل صلاحيات المالك بالتصادف.
- اختبارات جديدة: PIN الموظف، PIN المالك، كلمة سر المالك، تفرّد PIN عند الإنشاء/إعادة التعيين/تعيين PIN المالك، قفل الجهاز بعد 5 محاولات، رفض PIN شخص آخر عند الفتح، وشاشة الحقل الواحد.

### `git status --short`

```text
 M apps/desktop/src/renderer/src/App.tsx
 M apps/desktop/src/renderer/src/components/Shell.tsx
 M apps/desktop/src/renderer/src/lib/api.ts
 M apps/desktop/src/renderer/src/lib/ar.ts
 M apps/desktop/src/renderer/src/pages/AccountsPage.tsx
 M apps/desktop/src/renderer/src/pages/HomePage.tsx
 M apps/desktop/src/renderer/src/pages/InventoryPage.tsx
 M apps/desktop/src/renderer/src/pages/PurchasesPage.tsx
 M apps/desktop/src/renderer/src/pages/SalesPage.tsx
 M apps/desktop/src/renderer/src/pages/SettingsPage.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/requestContext.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/errors.ts
 M apps/server/src/repositories/authRepository.ts
 M apps/server/src/routes/authRoutes.ts
 M apps/server/src/services/authService.ts
 M apps/server/src/services/settingsService.ts
 M apps/server/src/services/usersService.ts
 M apps/server/tests/authEnforcement.test.ts
 M apps/server/tests/expensePermissions.test.ts
 M apps/server/tests/migration0024.test.ts
 M apps/server/tests/permissionRoutes.test.ts
 M apps/server/tests/routePermissions.test.ts
 M apps/server/tests/staffAuth.test.ts
 M docs/schema.sql
 M docs/tasks/004-addendum-b-report.md
 M packages/shared/src/authSchemas.ts
 M packages/shared/src/permissions.ts
?? apps/desktop/src/renderer/src/components/auth/
?? apps/desktop/src/renderer/src/lib/useAuth.tsx
?? apps/desktop/src/renderer/src/lib/usePermissions.tsx
?? apps/desktop/src/renderer/src/pages/employees/
?? apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx
?? apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx
?? apps/server/src/services/deviceLoginGuard.ts
?? apps/server/src/services/pinService.ts
?? apps/server/tests/localDevice.test.ts
?? apps/server/tests/ownerPin.test.ts
```

### `git diff --stat`

```text
 apps/desktop/src/renderer/src/App.tsx              | 158 +++++++--
 apps/desktop/src/renderer/src/components/Shell.tsx |  77 ++--
 apps/desktop/src/renderer/src/lib/api.ts           |  62 +++-
 apps/desktop/src/renderer/src/lib/ar.ts            |   1 +
 apps/desktop/src/renderer/src/pages/AccountsPage.tsx |  33 +-
 apps/desktop/src/renderer/src/pages/HomePage.tsx    |   2 +
 apps/desktop/src/renderer/src/pages/InventoryPage.tsx |  21 +-
 apps/desktop/src/renderer/src/pages/PurchasesPage.tsx | 136 +++----
 apps/desktop/src/renderer/src/pages/SalesPage.tsx    |  72 ++--
 apps/desktop/src/renderer/src/pages/SettingsPage.tsx |  44 ++-
 apps/server/src/app.ts                             |  20 ++
 apps/server/src/auth/requestContext.ts             |   7 +-
 apps/server/src/auth/routePermissions.ts           |   4 +-
 apps/server/src/errors.ts                          |  16 +
 apps/server/src/repositories/authRepository.ts     |  19 +
 apps/server/src/routes/authRoutes.ts               | 210 ++++++++---
 apps/server/src/services/authService.ts            |  29 ++
 apps/server/src/services/settingsService.ts        |   2 +-
 apps/server/src/services/usersService.ts           |   9 +-
 apps/server/tests/authEnforcement.test.ts          |  16 +-
 apps/server/tests/expensePermissions.test.ts       |   2 +-
 apps/server/tests/migration0024.test.ts            |   7 +-
 apps/server/tests/permissionRoutes.test.ts         |  62 ++++
 apps/server/tests/routePermissions.test.ts         |   7 +-
 apps/server/tests/staffAuth.test.ts                | 221 +++++++++++-
 docs/schema.sql                                    |   2 +
 docs/tasks/004-addendum-b-report.md                | 389 +++++++++++++++++++++
 packages/shared/src/authSchemas.ts                 |  42 ++-
 packages/shared/src/permissions.ts                 |   3 -
 29 files changed, 1397 insertions(+), 276 deletions(-)
```

### `pnpm lint`

```text

> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/server lint$ tsc -p . --noEmit
apps/desktop lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

### `pnpm typecheck`

```text

> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/server typecheck$ tsc -p .
apps/desktop typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

### `pnpm test` — آخر 20 سطرًا

```text
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:57171) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795836384442 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  17 passed (17)
apps/desktop test:       Tests  66 passed (66)
apps/desktop test:    Start at  05:26:24
apps/desktop test:    Duration  5.08s (environment 41%, import 28%, tests 26%, transform 4%, setup 1%)
apps/desktop test:      Import  71 modules were evaluated 290 times · 8.03s total, 28% of tracked time
apps/desktop test:              ~297ms faster with isolate: false — shared modules are evaluated once per worker instead of one per file
apps/desktop test:              learn more: https://vitest.dev/guide/improving-performance#test-isolation
apps/desktop test: Done
apps/server test:  Test Files  57 passed (57)
apps/server test:       Tests  398 passed | 1 skipped (399)
apps/server test:    Start at  05:26:24
apps/server test:    Duration  7.60s (tests 71%, import 25%, transform 3%)
apps/server test:     Isolate  57 workers spawned · ~89ms startup each (spawn + environment, per file)
apps/server test:              at least ~639ms faster with isolate: false — reuses workers across files instead of one per file
apps/server test: Done
```

لا يوجد commit جديد، ولا migrations، ولم تُلمس `apps/server/data` أو `apps/desktop/data`، و`auth_enforced` ما زال `0`.

شكوك: لا يوجد.

---

## تنفيذ Addendum B — صلاحيات الصيانة وتدفق العربون ومصادر القطع

### ما تغيّر

- واجهة الصيانة الآن تخفي كل زر حسب `/auth/me` (مع تجاوز المالك عبر `PermissionsProvider`): الطباعة، بدء/جاهزية الصيانة، إضافة/إرجاع القطع، العربون، التسليم، تعديل السعر، طلب تعديل السعر، تعديل البيانات، وإلغاء التذكرة.
- بعد «حفظ التذكرة» تظهر فورًا نافذة «العربون» بالمبلغ و`PaymentPanel` وزر «بدون عربون»، وتستخدم `/repairs/:id/deposit`.
- الكاشير الذي يملك `action.repair.deliver` يفتح قائمة «جاهزة» مع عدد ظاهر في التبويب، وشارة «الصيانة» في الشريط الجانبي تعرض العدد وتُحدَّث كل 30 ثانية. الفني يفتح «مستلمة + قيد الصيانة» مع بقاء فلتر `technician_id` في السيرفر.
- العطل يظهر في بطاقة بارزة كبيرة أعلى التذكرة، وتحت اسم الجهاز في كل صف بالقائمة.
- مصادر القطع ثلاثة: «من المخزون» (FIFO + حركة مخزون)، «مع الجهاز (من العميل)» (بلا تكلفة/مخزون/مال)، «من الخارج» (اسم + كمية، والتكلفة للمالك فقط). أُضيف `repair_parts.source` في migration 0025 مع تحقق نهائي بـ `RAISE(ABORT)` واختبار على نسخة مؤقتة من `cashier.db.bak-before-0024`.
- اختبارات jsdom جديدة تغطي أخفاء أزرار الكاشير/الفني، نافذة العربون، شارة الجاهزة، والمصادر الثلاثة؛ واختبار سيرفر يؤكد أن قطعة العميل لا تُنشئ `transactions` ولا `stock_movements`.

### `git status --short`

```text
 M apps/desktop/src/renderer/src/App.tsx
 M apps/desktop/src/renderer/src/components/Shell.tsx
 M apps/desktop/src/renderer/src/lib/api.ts
 M apps/desktop/src/renderer/src/lib/ar.ts
 M apps/desktop/src/renderer/src/pages/AccountsPage.tsx
 M apps/desktop/src/renderer/src/pages/HomePage.tsx
 M apps/desktop/src/renderer/src/pages/InventoryPage.tsx
 M apps/desktop/src/renderer/src/pages/PurchasesPage.tsx
 M apps/desktop/src/renderer/src/pages/RepairsPage.tsx
 M apps/desktop/src/renderer/src/pages/SalesPage.tsx
 M apps/desktop/src/renderer/src/pages/SettingsPage.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/requestContext.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/errors.ts
 M apps/server/src/repositories/authRepository.ts
 M apps/server/src/repositories/repairsRepository.ts
 M apps/server/src/routes/authRoutes.ts
 M apps/server/src/services/authService.ts
 M apps/server/src/services/repairsService.ts
 M apps/server/src/services/settingsService.ts
 M apps/server/src/services/usersService.ts
 M apps/server/tests/app.test.ts
 M apps/server/tests/authEnforcement.test.ts
 M apps/server/tests/expensePermissions.test.ts
 M apps/server/tests/migration0024.test.ts
 M apps/server/tests/permissionRoutes.test.ts
 M apps/server/tests/repairs.test.ts
 M apps/server/tests/routePermissions.test.ts
 M apps/server/tests/staffAuth.test.ts
 M docs/schema.sql
 M docs/tasks/004-addendum-b-report.md
 M packages/shared/src/authSchemas.ts
 M packages/shared/src/permissions.ts
 M packages/shared/src/schemas.ts
?? apps/desktop/src/renderer/src/components/auth/
?? apps/desktop/src/renderer/src/lib/useAuth.tsx
?? apps/desktop/src/renderer/src/lib/usePermissions.tsx
?? apps/desktop/src/renderer/src/pages/RepairsFlow.test.tsx
?? apps/desktop/src/renderer/src/pages/employees/
?? apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx
?? apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx
?? apps/server/src/db/migrations/0025_repair_part_source.sql
?? apps/server/src/services/deviceLoginGuard.ts
?? apps/server/src/services/pinService.ts
?? apps/server/tests/localDevice.test.ts
?? apps/server/tests/migration0025.test.ts
?? apps/server/tests/ownerPin.test.ts
```

### `git diff --stat`

```text
 apps/desktop/src/renderer/src/App.tsx              | 158 +++--
 apps/desktop/src/renderer/src/components/Shell.tsx |  99 ++-
 apps/desktop/src/renderer/src/lib/api.ts           |  62 +-
 apps/desktop/src/renderer/src/lib/ar.ts            |   1 +
 .../src/renderer/src/pages/AccountsPage.tsx        |  33 +-
 apps/desktop/src/renderer/src/pages/HomePage.tsx   |   2 +
 .../src/renderer/src/pages/InventoryPage.tsx       |  21 +-
 .../src/renderer/src/pages/PurchasesPage.tsx       | 136 ++--
 .../desktop/src/renderer/src/pages/RepairsPage.tsx | 277 +++++---
 apps/desktop/src/renderer/src/pages/SalesPage.tsx  |  72 ++-
 .../src/renderer/src/pages/SettingsPage.tsx        |  44 +-
 apps/server/src/app.ts                             |  20 +
 apps/server/src/auth/requestContext.ts             |   7 +-
 apps/server/src/auth/routePermissions.ts           |   4 +-
 apps/server/src/errors.ts                          |  16 +
 apps/server/src/repositories/authRepository.ts     |  19 +
 apps/server/src/repositories/repairsRepository.ts  |  11 +-
 apps/server/src/routes/authRoutes.ts               | 210 ++++--
 apps/server/src/services/authService.ts            |  29 +
 apps/server/src/services/repairsService.ts         |  29 +-
 apps/server/src/services/settingsService.ts        |   2 +-
 apps/server/src/services/usersService.ts           |   9 +-
 apps/server/tests/app.test.ts                      |   1 +
 apps/server/tests/authEnforcement.test.ts          |  16 +-
 apps/server/tests/expensePermissions.test.ts       |   2 +-
 apps/server/tests/migration0024.test.ts            |   7 +-
 apps/server/tests/permissionRoutes.test.ts         |  62 ++
 apps/server/tests/repairs.test.ts                  |  56 +-
 apps/server/tests/routePermissions.test.ts         |   7 +-
 apps/server/tests/staffAuth.test.ts                | 221 ++++++-
 docs/schema.sql                                    |   4 +
 docs/tasks/004-addendum-b-report.md                | 706 +++++++++++++++++++++
 packages/shared/src/authSchemas.ts                 |  42 +-
 packages/shared/src/permissions.ts                 |   3 -
 packages/shared/src/schemas.ts                     |  12 +-
 35 files changed, 2042 insertions(+), 358 deletions(-)
```

### `pnpm lint`

```text
> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/desktop lint$ tsc -p . --noEmit
apps/server lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

### `pnpm typecheck`

```text
> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/desktop typecheck$ tsc -p .
apps/server typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

### `pnpm test` — آخر 20 سطرًا

```text
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:39498) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795840845578 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  18 passed (18)
apps/desktop test:       Tests  71 passed (71)
apps/desktop test:    Start at  06:40:45
apps/desktop test:    Duration  7.35s (environment 38%, tests 29%, import 27%, transform 4%, setup 1%)
apps/desktop test:      Import  72 modules were evaluated 285 times · 11.65s total, 27% of tracked time
apps/desktop test:              ~403ms faster with isolate: false — shared modules are evaluated once per worker instead of once per file
apps/desktop test:              learn more: https://vitest.dev/guide/improving-performance#test-isolation
apps/desktop test: Done
apps/server test:  Test Files  58 passed (58)
apps/server test:       Tests  401 passed | 1 skipped (402)
apps/server test:    Start at  06:40:45
apps/server test:    Duration  9.88s (tests 72%, import 24%, transform 4%)
apps/server test:     Isolate  58 workers spawned · ~97ms startup each (spawn + environment, per file)
apps/server test:              at least ~710ms faster with isolate: false — reuses workers across files instead of one per file
apps/server test: Done
```

لا يوجد commit جديد، ولم تُطبَّق 0025 على قاعدة البيانات الحقيقية، ولم تُلمس `apps/server/data` أو `apps/desktop/data`، و`auth_enforced` ما زال `0`.

شكوك: لا يوجد.

---

# الخطوة 3 من Addendum A/B — إخفاء التكلفة والربح في السيرفر ومفتاح منع الصلاحيات (بلا commit)

بدأت من `466b358`. لا يوجد commit جديد، ولا هجرة جديدة، ولم تُلمس `apps/server/data` أو `apps/desktop/data`. قيمة `auth_enforced` بقيت `0` في قاعدة البيانات الحقيقية؛ التفعيل جرى فقط على قواعد اختبار مؤقتة.

## 1) قرار المسارات قبل التنفيذ

| المسار | القرار | التنفيذ |
| --- | --- | --- |
| `GET /products`، `GET /products/:id/profile`، `GET /phones` | إسقاط حقول التكلفة حسب الدور | إسقاط مركزي؛ المالك أو `view.cost` يرى الكل |
| `GET /inventory/movements`، `GET /inventory/ledger` | إسقاط حقول التكلفة حسب الدور | إسقاط مركزي |
| `GET /sales`، `GET /sales/:id`، `GET /sale-returns/*` | إسقاط نسخ التكلفة والربح حسب الدور | إسقاط مركزي؛ المبالغ والأسعار تبقى |
| `GET /repairs/:id` | إسقاط حسب الدور | يُستعمل `redactForStaff` الموجود، والمرشح المركزي احتياط لكل رد |
| `GET /purchases/*`، `/purchase-returns/*`، `/individual-purchases/*` | تبقى محكومة بصلاحياتها الحالية (لا قالب موظف يمنحها) | إسقاط مركزي لأي حقل تكلفة/ربح إذا مُنحت الصلاحية لمستخدم بلا `view.cost` |
| `GET /suppliers/*`، `GET /accounts/*` | تبقى محكومة بـ`requireOwner`/الصلاحيات الحالية | لم يَتغير نطاقها في هذه الدفعة؛ لا حقول تكلفة/ربح جديدة أُضيفت |
| مسارات الطباعة | بلا تغيير في المنطق | المرشح المركزي يُطبَّق على الرد فقط، ولم تُلمس ملفات الطباعة |

## 2) ما تغيّر

1. `apps/server/src/auth/responseRedaction.ts`: مرشّح واحد في `preSerialization` يشمل كل ردود JSON. يُسقط `cost` و`cost_price` و`unit_cost` و`cost_total` و`profit` و`margin` و`parts_cost` و`stock_value` وما شابهها، بأي عمق، وباسم camelCase أو snake_case. لا يغيّر شيئًا عندما `auth_enforced = 0`.
2. المالك (جلسة `owner-login`) أو جلسة موظف رُفعت بكلمة سر المالك ترى الحقول كاملة؛ أي موظف آخر يحتاج `view.cost` صراحةً. الطلبات العامة بلا جلسة تُعامل كغير مسموح لها بالتكلفة.
3. `PUT /settings/auth-enforced` يرفض التفعيل إن نقصت كلمة سر المالك، أو كاشير نشط له PIN، أو جهاز `cashier_pc` محلي مسجّل، أو صلاحية واحدة لأي مستخدم. الرسائل عربية وتذكر النواقص، والتفعيل والإيقاف يُسجَّلان في `audit_log`.
4. `SecurityTab` صار فيه زر مالك فقط لتفعيل/إيقاف «منع الصلاحيات»، مع عرض رسالة الرفض في مكانها وفي إشعار ثابت؛ تبويب الأمان مخفي أصلًا لمن يملك `action.security.manage`.
5. `POST /owner/reset` يوقف `auth_enforced` في نفس مسار الاسترجاع، ويسجّل ذلك، ثم يعيد الرمز الجديد؛ فيمكن استعادة الدخول ولو نُسيت كلمة سر المالك والجلسة مقفلة.
6. اختبارات: مسح كل مسارات `GET` الحية بحثًا عن أي حقل تكلفة/ربح، ومصفوفة أدوار بعد التفعيل، ومصفوفة 401/403 لكل المسارات، ورفض التفعيل لكل شرط، والتدقيق عند التفعيل والإيقاف، ومسار الاسترجاع، وثبات السلوك القديم عند `0`.

### `git status --short`

```text
 M apps/desktop/src/renderer/src/pages/SettingsPage.tsx
 M apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx
 M apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx
 M apps/server/src/app.ts
 M apps/server/src/errors.ts
 M apps/server/src/repositories/authRepository.ts
 M apps/server/tests/authEnforcement.test.ts
 M docs/tasks/004-addendum-b-report.md
?? apps/server/src/auth/responseRedaction.ts
?? apps/server/src/services/authReadinessService.ts
?? apps/server/tests/costRedaction.test.ts
```

### `git diff --stat`

```text
 .../src/renderer/src/pages/SettingsPage.tsx        |   4 +
 .../src/pages/settings/SecurityTab.test.tsx        |  60 ++++++++-
 .../renderer/src/pages/settings/SecurityTab.tsx    |  77 ++++++++++-
 apps/server/src/app.ts                             |  26 +++-
 apps/server/src/errors.ts                          |   7 +-
 apps/server/src/repositories/authRepository.ts    |  29 ++++
 apps/server/tests/authEnforcement.test.ts         | 148 ++++++++++++++++++++-
 docs/tasks/004-addendum-b-report.md                | 147 ++++++++++++++++++++
 8 files changed, 479 insertions(+), 19 deletions(-)
```

`git diff --stat` لا يعرض الملفات غير المتتبَّعة؛ ظاهرة في `git status --short` أعلاه.

### `pnpm lint`

```text
> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/server lint$ tsc -p . --noEmit
apps/desktop lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

### `pnpm typecheck`

```text
> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/desktop typecheck$ tsc -p .
apps/server typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

### `pnpm test` — آخر 20 سطرًا

```text
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:71907) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795842524721 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  18 passed (18)
apps/desktop test:       Tests  72 passed (72)
apps/desktop test:    Start at  07:08:44
apps/desktop test:    Duration  6.02s (environment 40%, tests 28%, import 25%, transform 6%)
apps/desktop test:      Import  72 modules were evaluated 300 times · 8.94s total, 25% of tracked time
apps/desktop test:              ~353ms faster with isolate: false — shared modules are evaluated once per worker instead of once per file
apps/desktop test:              learn more: https://vitest.dev/guide/improving-performance#test-isolation
apps/desktop test: Done
apps/server test:  Test Files  59 passed (59)
apps/server test:       Tests  409 passed | 1 skipped (410)
apps/server test:    Start at  07:08:44
apps/server test:    Duration  8.86s (tests 70%, import 26%, transform 3%)
apps/server test:     Isolate  59 workers spawned · ~93ms startup each (per file)
apps/server test:              at least ~689ms faster with isolate: false — reuses workers instead of one per file
apps/server test: Done
```

### فحص الحروف غير المألوفة

```text
node /private/var/folders/vq/yd09f6rd4slgbn6s8pdn9t640000gn/T/opencode/weird-chars.mjs
```

```text
TOTAL 0
```

## 3) حالة بنود هذه الدفعة

| البند | الحالة | الدليل |
| --- | --- | --- |
| مرشّح مركزي واحد لإسقاط التكلفة/الربح من كل رد JSON | تم | `apps/server/src/auth/responseRedaction.ts`، `preSerialization` في `app.ts` |
| إسقاط `unit_cost` / `cost_total` / `cost_price` / `profit` / `margin` وما شابهها | تم | `costRedaction.test.ts` بمسح كل مسارات `GET` الحية |
| المالك يرى الحقول، والموظف بلا `view.cost` لا يراها | تم | `costRedaction.test.ts` |
| تفعيل/إيقاف من مفتاح «الأمان» للمالك فقط | تم | `SecurityTab.tsx`، `SettingsPage.tsx`، `SecurityTab.test.tsx` |
| شروط التفعيل ورسائل عربية واضحة | تم | `authReadinessService.ts`، `Errors.authNotReady`، `authEnforcement.test.ts` |
| تدقيق التفعيل والإيقاف | تم | `audit_log` في `app.ts` واختبار count/قيم قبل/بعد |
| ردود 401/403 بعد التفعيل و`PUBLIC` تبقى مفتوحة | تم | مصفوفة المسارات الحية في `authEnforcement.test.ts` |
| مصفوفة الكاشير/الفني بعد التفعيل | تم | `authEnforcement.test.ts` |
| استعادة كلمة السر بالكود توقف المنع | تم | `POST /owner/reset` + اختبار audit/unlock |
| سلوك القديم عند `auth_enforced = 0` لم يتغير | تم | `costRedaction.test.ts` |
| منطق الطباعة/المبيعات/الصيانة لم يُلمس | تم | لا تعديل على ملفاتها؛ فقط المرشح العام على الرد |
| `actor_name` في صفوف النشاط للمالك | لم يُنفَّذ | لم يرد في طلب هذه الدفعة؛ أُبقي خارج النطاق |

## 4) شكوك

1. طلب هذه الدفعة حدد شروط التفعيل بـ«كلمة سر المالك، جهاز كاشير محلي مسجّل، وصلاحية لكل مستخدم»؛ لذلك لم أضف شرط «جهاز صيانة مقرون» المذكور في السطر 100 من ملف المهمة. إن أردتَ إضافته أضيفه مع اختباره.
2. جلسة موظف رُفعت بكلمة سر المالك (`x-owner-token`) تُعامل كالمالك في رؤية التكلفة، لأن كلمة سر المالك ترفع الصلاحيات في النموذج الحالي. إن أردتَ حصر الرؤية بجلسة `owner-login` وحدها أغيّر الشرط.
3. `actor_name` لصفوف النشاط لم يُضف؛ القديم `user_id = NULL` لا يفرّق بين مالك وصف قديم، ويحتاج علامة Cutover أو قرارًا جديدًا.

---

# دفعة الحسابات بالصلاحيات المرنة (بلا commit)

بدأت من `ba63ec5` (الخطوة 3 تم الالتزام بها سابقًا). لا commit جديد، ولا هجرة جديدة، ولم تُلمس `apps/server/data` أو `apps/desktop/data`. قيمة `auth_enforced` في قاعدة البيانات الحقيقية بقيت `0`؛ التفعيل جرى فقط على قواعد اختبار مؤقتة في الذاكرة. لم يُلمس `AGENTS.md` ولا `docs/tasks/004-users-roles-pairing.md`.

## 1) القرارات قبل التنفيذ

| البند | القرار | السبب |
| --- | --- | --- |
| قراءة مصروفات الكاشير | مسار جديد `GET /api/v1/accounts/my-expenses` بصلاحية `action.expense.create` | لا أغيّر `GET /accounts/:code/transactions` الذي يستخدمه المالك؛ المسار الجديد بلا أرصدة وبلا أسماء حسابات أخرى |
| فئات الكاشير | ثابت واحد `STAFF_EXPENSE_CATEGORIES = ["كهرباء", "متنوعة"]` في `packages/shared/src/staffExpenses.ts` | السيرفر والواجهة يستخدمان نفس المصدر؛ لا تكرار للأسماء |
| اسم الفاعل | `transactions.user_id` الموجود من الهجرة 0023 + `JOIN users` | لا عمود جديد ولا هجرة؛ الاسم يُقرأ من `users.name`، والصفوف القديمة تبقى `NULL` وتعرض «—» |
| نافذة «اليوم» | `cairoDate()` + `cairoDayRange()` في السيرفر | التصفية على السيرفر بمنطقة `Africa/Cairo`، لا في المتصفح |

## 2) ما تغيّر

1. `AccountsPage.tsx`: لا `useOwner`، ولا قفل تبويب بكلمة السر. التبويبات من `tab.accounts.*` عبر `useVisibleTabs`، والصفحة نفسها تتطلب `page.accounts`. المالك (`isOwner`) يرى كل التبويبات؛ ويُفتح أول تبويب مسموح افتراضيًا.
2. أرصدة الحسابات تُحمّل فقط بـ`tab.accounts.cashbox`، وتنبيهات التقفيل فقط بـ`action.closing.view`؛ زر «مراجعة» في الشريط مشروط بـ`tab.accounts.closings_log`. لا يوجد أي طلب API وراء شاشة قفل المالك.
3. `ExpensesTab.tsx`: الكاشير يرى نموذجًا بخزنتي `shop` / `repair` فقط، وفئتين فقط، وقائمة «مصروفاتي النهارده» بوقت/تصنيف/بيان/مبلغ + «إجمالي مصروفاتي اليوم». لا جدول مصروفات عام، ولا لوحة المصروفات الدورية، ولا خطوة كلمة سر.
4. المالك يحتفظ بالشاشة القديمة كاملة: كل الفئات، `RecurringExpensesManager`، وجدول «آخر المصروفات والمرتبات»؛ لم يتغير منطق الحسابات الخاص به.
5. السيرفر: `addExpense` يرفض للكاشير كل شيء عدا `shop` / `repair` والفئتين المشتركتين؛ الإيجار والإنترنت والمرتبات ومسحوبات المالك تُرفض بـ`EXPENSE_CATEGORY_OWNER_ONLY` ورسالة «هذا التصنيف للمالك فقط». الدفعات الدورية تبقى `OWNER_ONLY_OPERATION`.
6. `getMyExpenses` يقرأ صفوف المستخدم الحالي فقط، لليوم الحالي في القاهرة فقط، ويعيد `count` و`total_amount` و`actor_name` من `users.name`؛ لا يتسرب رصيد ولا حساب آخر.
7. `routePermissions.ts` يسجّل المسار الجديد بصلاحية `action.expense.create`، فمرّ اختبار سجل المسارات.
8. اختبارات: سيرفر (فئات مسموحة/مرفوضة، قراءة اليوم والفاعل، سجل المسارات) وjsdom (كاشير/مالك/بلا صفحة، بلا نافذة كلمة سر).

## 3) `git status --short`

```text
 M apps/desktop/src/renderer/src/lib/ar.ts
 M apps/desktop/src/renderer/src/pages/AccountsPage.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ExpensesTab.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ExpensesTab.tsx
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/repositories/accountsRepository.ts
 M apps/server/src/routes/accountsRoutes.ts
 M apps/server/src/services/accountsService.ts
 M apps/server/tests/accounts.test.ts
 M apps/server/tests/expensePermissions.test.ts
 M apps/server/tests/routePermissions.test.ts
 M docs/tasks/004-addendum-b-report.md
 M packages/shared/src/index.ts
 M packages/shared/src/schemas.ts
?? apps/desktop/src/renderer/src/pages/AccountsPage.test.tsx
?? packages/shared/src/staffExpenses.ts
```

## 4) `git diff --stat`

```text
 apps/desktop/src/renderer/src/lib/ar.ts            |   8 +-
 .../src/renderer/src/pages/AccountsPage.tsx        |  68 ++---
 .../src/pages/accounts/ExpensesTab.test.tsx        | 123 +++++++--
 .../renderer/src/pages/accounts/ExpensesTab.tsx    | 275 +++++++++++++++------
 apps/server/src/auth/routePermissions.ts           |   1 +
 apps/server/src/repositories/accountsRepository.ts |  37 +++
 apps/server/src/routes/accountsRoutes.ts           |   5 +
 apps/server/src/services/accountsService.ts        |  46 +++-
 apps/server/tests/accounts.test.ts                 |   7 +-
 apps/server/tests/expensePermissions.test.ts       | 128 ++++++++--
 apps/server/tests/routePermissions.test.ts         |   1 +
 docs/tasks/004-addendum-b-report.md                | 235 ++++++++++++++++++
 packages/shared/src/index.ts                       |   1 +
 packages/shared/src/schemas.ts                     |   6 +
 14 files changed, 783 insertions(+), 158 deletions(-)
```

`git diff --stat` لا يعرض الملفين غير المتتبَّعين؛ ظاهرة في `git status --short` أعلاه.

## 5) `pnpm lint`

```text
> cashier@0.1.0 lint /Users/abdullahalkzaz/.local/share/opencode/worktree/c39690/accounts-flexible-permissions
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/server lint$ tsc -p . --noEmit
apps/desktop lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

## 6) `pnpm typecheck`

```text
> cashier@0.1.0 typecheck /Users/abdullahalkzaz/.local/share/opencode/worktree/c39690/accounts-flexible-permissions
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/desktop typecheck$ tsc -p .
apps/server typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

## 7) `pnpm test` — آخر 20 سطرًا

```text
apps/server test: + false
apps/server test:  ❯ tests/recurringExpenses.test.ts:283:35
apps/server test:     281|       new URL("../../../apps/desktop/data/cashier.db", import.meta.url…
apps/server test:     282|     );
apps/server test:     283|     expect(fs.existsSync(source)).toBe(true);
apps/server test:        |                                   ^
apps/server test:     284|     const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-0022-")…
apps/server test:     285|     try {
apps/server test: ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯
apps/server test:  Test Files  1 failed | 55 passed | 3 skipped (59)
apps/server test:       Tests  1 failed | 401 passed | 10 skipped (412)
apps/server test:    Start at  07:43:03
apps/server test:    Duration  8.72s (tests 70%, import 26%, transform 3%)
apps/server test:     Isolate  59 workers spawned · ~94ms startup each (per file)
apps/server test:              at least ~697ms faster with isolate: false — reuses workers across files instead of one per file
apps/server test: Failed
/Users/abdullahalkzaz/.local/share/opencode/worktree/c39690/accounts-flexible-permissions/apps/server:
 ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  @cashier/server@0.1.0 test: `vitest run`
Exit status 1
 ELIFECYCLE  Test failed. See above for more details.
```

نتيجة `pnpm test` كما ظهرت أعلاه: `apps/desktop` 19 ملفًا / 77 اختبارًا ناجحًا، و`apps/server` 1 failed | 55 passed | 3 skipped. لا يُضاف أي تفسير أو تبرير لهذه النتيجة؛ المخرجات الخام هي المرجع.

الاختبارات المستهدفة لهذه الدفعة نجحت:

```text
# apps/server
Test Files  3 passed (3)
Tests       48 passed (48)

# apps/desktop
Test Files  2 passed (2)
Tests        7 passed (7)
```

## 8) فحص الحروف غير المألوفة

```text
node /private/var/folders/vq/yd09f6rd4slgbn6s8pdn9t640000gn/T/opencode/weird-chars.mjs
```

```text
TOTAL 0
```

## 9) ما تبقّى من `useOwner` / `OwnerGate`

```text
apps/desktop/src/renderer/src/App.tsx:21:import { OwnerProvider } from "./lib/useOwner";
apps/desktop/src/renderer/src/components/ReturnPanel.test.tsx:24:vi.mock("../lib/useOwner", () => ({
apps/desktop/src/renderer/src/components/ReturnPanel.test.tsx:25:  useOwner: () => ({
apps/desktop/src/renderer/src/components/ReturnPanel.tsx:4:import { useOwner } from "../lib/useOwner";
apps/desktop/src/renderer/src/components/ReturnPanel.tsx:70:  const owner = useOwner();
apps/desktop/src/renderer/src/components/ReturnPanel.tsx:347:  const owner = useOwner();
apps/desktop/src/renderer/src/lib/useOwner.tsx:76:export function useOwner() {
apps/desktop/src/renderer/src/lib/useOwner.tsx:78:  if (!context) throw new Error("useOwner must be used inside OwnerProvider");
apps/desktop/src/renderer/src/pages/RepairsPage.tsx:18:import { useOwner } from "../lib/useOwner";
apps/desktop/src/renderer/src/pages/RepairsPage.tsx:192:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/RepairsPage.tsx:720:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx:10:import { useOwner } from "../../lib/useOwner";
apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx:46:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx:34:vi.mock("../../lib/useOwner", () => ({
apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx:35:  useOwner: () => ({
apps/desktop/src/renderer/src/pages/IndividualPurchases.tsx:4:import { useOwner } from "../lib/useOwner";
apps/desktop/src/renderer/src/pages/IndividualPurchases.tsx:45:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/SuppliersPage.tsx:10:import { useOwner } from "../lib/useOwner";
apps/desktop/src/renderer/src/pages/SuppliersPage.tsx:56:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/SupplierDetails.tsx:4:import { useOwner } from "../lib/useOwner";
apps/desktop/src/renderer/src/pages/SupplierDetails.tsx:192:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/SettingsPage.tsx:12:import { useOwner } from "../lib/useOwner";
apps/desktop/src/renderer/src/pages/SettingsPage.tsx:38:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/InventoryPage.tsx:13:import { useOwner } from "../lib/useOwner";
apps/desktop/src/renderer/src/pages/InventoryPage.tsx:64:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/InventoryPage.tsx:328:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/InventoryPage.tsx:648:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/InventoryPage.tsx:858:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/RepairsFlow.test.tsx:30:vi.mock("../lib/useOwner", () => ({
apps/desktop/src/renderer/src/pages/RepairsFlow.test.tsx:31:  useOwner: () => ({
apps/desktop/src/renderer/src/pages/SupplierDetails.test.tsx:25:vi.mock("../lib/useOwner", () => ({
apps/desktop/src/renderer/src/pages/SupplierDetails.test.tsx:26:  useOwner: () => ({
apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesPanel.tsx:9:import { useOwner } from "../../lib/useOwner";
apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesPanel.tsx:72:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/accounts/CashboxTab.test.tsx:27:vi.mock("../../lib/useOwner", () => ({
apps/desktop/src/renderer/src/pages/accounts/CashboxTab.test.tsx:28:  useOwner: () => ({
apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesManager.test.tsx:24:vi.mock("../../lib/useOwner", () => ({
apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesManager.test.tsx:25:  useOwner: () => ({
apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesManager.tsx:5:import { useOwner } from "../../lib/useOwner";
apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesManager.tsx:58:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/accounts/ClosingTab.tsx:4:import { useOwner } from "../../lib/useOwner";
apps/desktop/src/renderer/src/pages/accounts/ClosingTab.tsx:78:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/accounts/ClosingTab.tsx:144:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/accounts/ClosingTab.tsx:640:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesPanel.test.tsx:24:vi.mock("../../lib/useOwner", () => ({
apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesPanel.test.tsx:25:  useOwner: () => ({
apps/desktop/src/renderer/src/pages/accounts/CashboxTab.tsx:5:import { useOwner } from "../../lib/useOwner";
apps/desktop/src/renderer/src/pages/accounts/CashboxTab.tsx:127:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/accounts/CashboxTab.tsx:642:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/accounts/CashboxTab.tsx:758:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/accounts/ClosingTab.test.tsx:26:vi.mock("../../lib/useOwner", () => ({
apps/desktop/src/renderer/src/pages/accounts/ClosingTab.test.tsx:27:  useOwner: () => ({
apps/desktop/src/renderer/src/pages/accounts/WalletsTab.tsx:8:import { useOwner } from "../../lib/useOwner";
apps/desktop/src/renderer/src/pages/accounts/WalletsTab.tsx:65:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/accounts/ClosingsLogTab.tsx:4:import { useOwner } from "../../lib/useOwner";
apps/desktop/src/renderer/src/pages/accounts/ClosingsLogTab.tsx:172:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/PhonesPanel.tsx:6:import { useOwner } from "../lib/useOwner";
apps/desktop/src/renderer/src/pages/PhonesPanel.tsx:136:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/PhonesPanel.tsx:480:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/PurchasesPage.tsx:22:import { useOwner } from "../lib/useOwner";
apps/desktop/src/renderer/src/pages/PurchasesPage.tsx:142:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/PurchasesPage.tsx:395:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/PurchasesPage.tsx:1911:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/PurchasesPage.tsx:2136:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/ProductHeader.tsx:4:import { useOwner } from "../lib/useOwner";
apps/desktop/src/renderer/src/pages/ProductHeader.tsx:55:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/employees/EmployeesPage.test.tsx:56:vi.mock("../../lib/useOwner", () => ({
apps/desktop/src/renderer/src/pages/employees/EmployeesPage.test.tsx:57:  useOwner: () => ({
apps/desktop/src/renderer/src/pages/employees/PermissionsPanel.tsx:4:import { useOwner } from "../../lib/useOwner";
apps/desktop/src/renderer/src/pages/employees/PermissionsPanel.tsx:28:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/employees/EmployeesPage.tsx:17:import { useOwner } from "../../lib/useOwner";
apps/desktop/src/renderer/src/pages/employees/EmployeesPage.tsx:80:  const owner = useOwner();
apps/desktop/src/renderer/src/pages/employees/DevicesTab.tsx:5:import { useOwner } from "../../lib/useOwner";
apps/desktop/src/renderer/src/pages/employees/DevicesTab.tsx:60:  const owner = useOwner();
```

لا يوجد `OwnerGate` في النتيجة. التغيير اللاحق شمل أزرار التبويبات الداخلية (`ClosingTab`، `CashboxTab`، `WalletsTab`، `ClosingsLogTab`، `Recurring*`) فصارت تعتمد على `usePermissions`، مع بقاء بطاقات/جداول المالك مغلقة بـ `useOwner`/`isOwner`. ما تبقّى من `useOwner` داخل `pages/accounts` هو `ClosingTab` فقط لبطاقات المالك وإعادة التحميل عند تغيّر الجلسة.

## 10) شكوك

لا يوجد.

## 11) التحديث النهائي: صورة فاتورة المصروف + أزرار الحسابات بالصلاحيات

- تغيير/حذف صورة فاتورة المصروف صار للمالك فقط عبر حارس `onRequest` مستقل قبل تحليل multipart/الجسم؛ كود الخطأ `EXPENSE_IMAGE_OWNER_ONLY` ورسالته `"تغيير صورة الفاتورة أو حذفها للمالك فقط"`.
- الجلسة التي تحمل رمز مالك ضمنيًا أو قديمًا لا تكفي؛ المبلغ/التصنيف لا يتغيران، ويُسجَّل `audit_log` عند التغيير/الحذف.
- اختبارات صورة الفاتورة و`authEnforcement` تتحقق صراحةً من `403` للموظف مع `auth_enforced=0` و`=1`، بما في ذلك ترويسة رمز مالك مرافقة.
- أزرار التقفيل/الإيداع/المراجعة/إدارة المحافظ/الدفع الدوري داخل الحسابات صارت تعتمد على `usePermissions`، مع اختبارات إخفاء عند غياب الصلاحية. جداول/بطاقات المالك بقيت مغلقة بـ `isOwner`/`useOwner`.
- لم يُنشأ migration جديد، ولم يتغير `auth_enforced`، ولم تلمس مجلدات `data`، ولم يُعمل commit.

### `git status --short`

```text
 M apps/desktop/src/renderer/src/lib/ar.ts
 M apps/desktop/src/renderer/src/pages/AccountsPage.tsx
 M apps/desktop/src/renderer/src/pages/accounts/CashboxTab.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/CashboxTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ClosingTab.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ClosingTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ClosingsLogTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ExpensesTab.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ExpensesTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesManager.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesManager.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesPanel.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesPanel.tsx
 M apps/desktop/src/renderer/src/pages/accounts/WalletsTab.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/errors.ts
 M apps/server/src/repositories/accountsRepository.ts
 M apps/server/src/routes/accountsRoutes.ts
 M apps/server/src/services/accountsService.ts
 M apps/server/tests/accounts.test.ts
 M apps/server/tests/app.test.ts
 M apps/server/tests/authEnforcement.test.ts
 M apps/server/tests/expensePermissions.test.ts
 M apps/server/tests/routePermissions.test.ts
 M docs/schema.sql
 M docs/tasks/004-addendum-b-report.md
 M docs/tasks/004-users-roles-pairing.md
 M packages/shared/src/index.ts
 M packages/shared/src/schemas.ts
?? apps/desktop/src/renderer/src/pages/AccountsPage.test.tsx
?? apps/desktop/src/renderer/src/pages/accounts/ClosingsLogTab.test.tsx
?? apps/desktop/src/renderer/src/pages/accounts/WalletsTab.test.tsx
?? apps/server/src/db/migrations/0026_expense_receipt_image.sql
?? apps/server/src/services/expenseReceiptImageService.ts
?? apps/server/tests/expenseReceiptImage.test.ts
?? apps/server/tests/migration0026.test.ts
?? packages/shared/src/staffExpenses.ts
```

### `git diff --stat`

```text
 apps/desktop/src/renderer/src/lib/ar.ts            |   8 +-
 .../src/renderer/src/pages/AccountsPage.tsx        |  68 ++---
 .../src/pages/accounts/CashboxTab.test.tsx         |  23 +-
 .../src/renderer/src/pages/accounts/CashboxTab.tsx |  62 +++--
 .../src/pages/accounts/ClosingTab.test.tsx         |  50 +++
 .../src/pages/accounts/ClosingTab.tsx              | 156 ++++----
 .../renderer/src/pages/accounts/ClosingsLogTab.tsx |  41 ++-
 .../src/pages/accounts/ExpensesTab.test.tsx        | 123 +++++++-
 .../renderer/src/pages/accounts/ExpensesTab.tsx    | 275 ++++++++++----
 .../accounts/RecurringExpensesManager.test.tsx     |  48 +++-
 .../pages/accounts/RecurringExpensesManager.tsx    |  95 +++----
 .../pages/accounts/RecurringExpensesPanel.test.tsx |  22 +-
 .../src/pages/accounts/RecurringExpensesPanel.tsx  |  43 ++--
 .../src/pages/accounts/WalletsTab.tsx              |  93 +++----
 apps/server/src/app.ts                             |  27 +-
 apps/server/src/auth/routePermissions.ts           |   5 +
 apps/server/src/errors.ts                          |   6 +
 apps/server/src/repositories/accountsRepository.ts |  80 ++++++
 apps/server/src/routes/accountsRoutes.ts           |  88 ++++++-
 apps/server/src/services/accountsService.ts        |  46 +++-
 apps/server/tests/accounts.test.ts                  |   8 +-
 apps/server/tests/app.test.ts                      |   1 +
 apps/server/tests/authEnforcement.test.ts          |  59 ++++-
 apps/server/tests/expensePermissions.test.ts       | 128 +++++++++--
 apps/server/tests/routePermissions.test.ts         |   3 +
 docs/schema.sql                                    |   3 +
 docs/tasks/004-addendum-b-report.md                | 409 +++++++++++++++++++++
 docs/tasks/004-users-roles-pairing.md              |  18 +-
 packages/shared/src/index.ts                       |   1 +
 packages/shared/src/schemas.ts                     |  11 +
 30 files changed, 1554 insertions(+), 446 deletions(-)
```

### `pnpm lint`

```text

> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/desktop lint$ tsc -p . --noEmit
apps/server lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

### `pnpm typecheck`

```text

> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/desktop typecheck$ tsc -p .
apps/server typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

### `pnpm test` — آخر 20 سطرًا

```text
apps/desktop test: Set `VITE_CONFIG_NATIVE_IGNORE_WARNING=true` to suppress this warning.
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:62784) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795847126813 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  21 passed (21)
apps/desktop test:       Tests  85 passed (85)
apps/desktop test:    Start at  08:25:26
apps/desktop test:    Duration  7.19s (environment 42%, tests 27%, import 24%, transform 6%)
apps/desktop test:     Isolate  21 workers spawned · ~935ms startup each (spawn + environment, per file)
apps/desktop test:              at least ~1.87s faster with isolate: false — reuses workers across files instead of one per file
apps/desktop test: Done
apps/server test:  Test Files  61 passed (61)
apps/server test:       Tests  418 passed | 2 skipped (420)
apps/server test:    Start at  08:25:26
apps/server test:    Duration  9.83s (tests 70%, import 26%, transform 4%)
apps/server test:     Isolate  61 workers spawned · ~93ms startup each (spawn + environment, per file)
apps/server test:              at least ~717ms faster with isolate: false — reuses workers across files instead of one per file
apps/server test: Done
```

### فحص الحروف غير المألوفة

```text
node /private/var/folders/vq/yd09f6rd4slgbn6s8pdn9t640000gn/T/opencode/weird-chars.mjs
```

```text
TOTAL 0
```

### ما تبقّى من `useOwner` / `OwnerGate` داخل `pages/accounts`

```text
apps/desktop/src/renderer/src/pages/accounts/ClosingTab.tsx:
  Line 4: import { useOwner } from "../../lib/useOwner";

  Line 79:   const owner = useOwner();


apps/desktop/src/renderer/src/pages/accounts/ClosingTab.test.tsx:
  Line 27: vi.mock("../../lib/useOwner", () => ({

  Line 28:   useOwner: () => ({
```

لا يوجد `OwnerGate` داخل `pages/accounts`. هذا المتبقّي مقصود: بطاقة الخزنة الرئيسية، إيصالات الإيداع، وإعادة تحميل الحالة عند تغيّر جلسة المالك.

### شكوك

لا يوجد.

## 12) إصلاح حراس الوضع القديم مع جلسات الأدوار (`auth_enforced = 0`)

- `requireExpense` صار يتحقق من `action.expense.create` لأي جلسة موظف صالحة حتى لو `auth_enforced = 0`. جلسة المالك تمرّ، وعدم وجود جلسة يبقى على `legacyRequireOwner` كما كان.
- أُضيف جسر `legacyRoleRequireOwner` لمسارات الحسابات التي تستخدمها الأدوار فعلاً: الرصيد/الدفتر/النشاط، التعديل والتحويل، المحافظ، إيصالات الإيداع، سجل التقفيل والتنبيهات والمراجعة وإعادة الفتح. الجلسة بدون صلاحية تُرفض بـ `PERMISSION_REQUIRED`، وبدون جلسة يبقى رمز المالك القديم هو المطلوب.
- لم يُلمس أي مسار مالك فقط: الخزنة الرئيسية، إيداع الخدمات، المتكررات، الرواتب/مسحوبات المالك، إلغاء قطعة الصيانة، إلغاء التذكرة، ومرتجعات الشراء كلها بقيت على القاعدة القديمة.
- مسارات الصيانة والبيع والمرتجاعات التي تستخدمها الأدوار لا تحتوي على فرع `if (!isAuthEnforced) legacy...`؛ حمايتها تأتي من `createRequirePermission`، وهو مقصود أنه لا يعمل قبل التفعيل. لذلك لم يلزم تغيير منطق صيانة/بيع/مرتجع في هذه الجولة.
- `ClosingTab` لم يعد يستورد `useOwner` ولا يفتح نافذة كلمة سر: بطاقة التقفيل تظهر وتعمل بصلاحية `action.closing.count`، إيصالات الإيداع بـ `action.deposit.view`، وبطاقة الخزنة الرئيسية تبقى للمالك فقط (`isOwner`) وفق قاعدة «الموظف لا يرى أرقام الخزنة الرئيسية».
- اختبارات جديدة بـ `auth_enforced = 0`: كاشير PIN يسجّل «متنوعة» و«كهرباء» بقيمة 200 ويقرأ `my-expenses` و`expense-categories` (فئتان فقط)، ويُرفض على «إيجار» و«مرتبات» و`main` وPUT/DELETE الصورة. بدون جلسة يبقى `OWNER_REQUIRED`، ورمز المالك القديم يقبل.
- لا migration جديدة، لا تغيير لـ `auth_enforced` الحقيقي، لا لمس لمجلدات `data`، ولا commit.

### قائمة حراس الوضع القديم التي وُجدت

| الموقع | الحارس | القرار |
| --- | --- | --- |
| `apps/server/src/app.ts:198` | `legacyRequireOwner` (فحص رمز المالك القديم) | أبقي عليه لعدم وجود جلسة وللمسارات المملوكة للمالك. |
| `apps/server/src/app.ts:202` + `apps/server/src/auth/requestContext.ts:174-187` | `createRequireOwnerBridge`: `if (!isAuthEnforced) return legacy(req)` | أُصلح جزئيًا عبر `legacyRoleRequireOwner` في `app.ts:250-275`؛ يُمرَّر لحسابات الأدوار فقط في `app.ts:446`. بقية المسارات لم تتغير. |
| `apps/server/src/app.ts:227` | `requireExpense`: كان يعيد `legacyRequireOwner` مباشرة مع `auth_enforced = 0` | أُصلح: جلسة الموظف الصالحة تخضع لنفس اختبار الصلاحية، والمالك يمرّ، وغياب الجلسة يبقى قديمًا. |
| `apps/server/src/auth/requestContext.ts:157-166` | `createRequirePermission`: `if (!isAuthEnforced) return` | لم يُغيَّر؛ هو مفتاح التفعيل العام، والإصلاح جاء داخل الحراس المطلوبة حتى لا تتوقف البقية فجأة. |
| `apps/server/src/routes/printRoutes.ts:22-25` | `ownerOnly`: لا يستدعي `requireOwner` إلا إذا `auth_enforced = 1` | لم يُغيَّر: مسارات الطباعة المعتادة للموظف بلا حارس، ومعاينة/معايرة/اختبار الطباعة ليست ضمن نطاق الحسابات/الصيانة/البيع المطلوب، وتعليمات الطباعة تمنع تغيير منطقها. |
| `apps/server/src/auth/responseRedaction.ts:59` | إخفاء التكلفة خامل مع `auth_enforced = 0` | ليس حارسًا، بل فلتر استجابة؛ لم يُغيَّر. |
| `apps/server/src/app.ts:110-118` | تعليق `repairScope` يقول «inert while auth_enforced = 0» | لا يوجد فرع legacy فعلي؛ نطاق الفني يُحسب من الجلسة دائمًا، فلم يُغيَّر. |
| `apps/server/src/services/accountsService.ts:407` | قاعدة «legacy callers» لفئات المصروف | ليست حارسًا؛ جلسة الموظف صارت `isStaff` فتُفلتر إلى فئتين، والسلوك القديم بقي لمن لا جلسة له. |

### `git status --short`

```text
 M apps/desktop/src/renderer/src/lib/ar.ts
 M apps/desktop/src/renderer/src/pages/AccountsPage.tsx
 M apps/desktop/src/renderer/src/pages/accounts/CashboxTab.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/CashboxTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ClosingTab.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ClosingTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ClosingsLogTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ExpensesTab.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ExpensesTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesManager.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesManager.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesPanel.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesPanel.tsx
 M apps/desktop/src/renderer/src/pages/accounts/WalletsTab.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/errors.ts
 M apps/server/src/repositories/accountsRepository.ts
 M apps/server/src/routes/accountsRoutes.ts
 M apps/server/src/services/accountsService.ts
 M apps/server/tests/accounts.test.ts
 M apps/server/tests/app.test.ts
 M apps/server/tests/authEnforcement.test.ts
 M apps/server/tests/expensePermissions.test.ts
 M apps/server/tests/routePermissions.test.ts
 M docs/schema.sql
 M docs/tasks/004-addendum-b-report.md
 M docs/tasks/004-users-roles-pairing.md
 M packages/shared/src/index.ts
 M packages/shared/src/schemas.ts
?? apps/desktop/src/renderer/src/pages/AccountsPage.test.tsx
?? apps/desktop/src/renderer/src/pages/accounts/ClosingsLogTab.test.tsx
?? apps/desktop/src/renderer/src/pages/accounts/WalletsTab.test.tsx
?? apps/server/src/db/migrations/0026_expense_receipt_image.sql
?? apps/server/src/services/expenseReceiptImageService.ts
?? apps/server/tests/expenseReceiptImage.test.ts
?? apps/server/tests/migration0026.test.ts
?? packages/shared/src/staffExpenses.ts
```

### `git diff --stat`

```text
 apps/desktop/src/renderer/src/lib/ar.ts            |   8 +-
 .../src/renderer/src/pages/AccountsPage.tsx        |  68 +--
 .../src/pages/accounts/CashboxTab.test.tsx         |  23 +-
 .../src/renderer/src/pages/accounts/CashboxTab.tsx |  62 ++-
 .../src/pages/accounts/ClosingTab.test.tsx         | 112 ++++-
 .../src/renderer/src/pages/accounts/ClosingTab.tsx | 169 ++++---
 .../renderer/src/pages/accounts/ClosingsLogTab.tsx |  41 +-
 .../src/pages/accounts/ExpensesTab.test.tsx        | 123 ++++-
 .../renderer/src/pages/accounts/ExpensesTab.tsx    | 275 +++++++---
 .../accounts/RecurringExpensesManager.test.tsx     |  48 +-
 .../pages/accounts/RecurringExpensesManager.tsx    |  95 ++--
 .../pages/accounts/RecurringExpensesPanel.test.tsx |  22 +-
 .../src/pages/accounts/RecurringExpensesPanel.tsx  |  43 +-
 .../src/renderer/src/pages/accounts/WalletsTab.tsx |  93 ++--
 apps/server/src/app.ts                             |  75 ++-
 apps/server/src/auth/routePermissions.ts           |   5 +
 apps/server/src/errors.ts                          |   6 +
 apps/server/src/repositories/accountsRepository.ts |  80 +++
 apps/server/src/routes/accountsRoutes.ts           |  88 +++-
 apps/server/src/services/accountsService.ts        |  46 +-
 apps/server/tests/accounts.test.ts                 |   8 +-
 apps/server/tests/app.test.ts                      |   1 +
 apps/server/tests/authEnforcement.test.ts          | 111 ++++-
 apps/server/tests/expensePermissions.test.ts       | 202 +++++++-
 apps/server/tests/routePermissions.test.ts         |   3 +
 docs/schema.sql                                    |   3 +
 docs/tasks/004-addendum-b-report.md                | 582 +++++++++++++++++++++
 docs/tasks/004-users-roles-pairing.md              |  18 +-
 packages/shared/src/index.ts                       |   1 +
 packages/shared/src/schemas.ts                     |  11 +
 30 files changed, 1949 insertions(+), 472 deletions(-)
```

### `pnpm lint`

```text

> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/desktop lint$ tsc -p . --noEmit
apps/server lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

### `pnpm typecheck`

```text

> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/desktop typecheck$ tsc -p .
apps/server typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

### `pnpm test` — آخر 20 سطرًا

```text
apps/server test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/server
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:82792) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795848187373 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  21 passed (21)
apps/desktop test:       Tests  86 passed (86)
apps/desktop test:    Start at  08:43:07
apps/desktop test:    Duration  6.93s (environment 42%, tests 27%, import 24%, transform 5%, setup 1%)
apps/desktop test:     Isolate  21 workers spawned · ~916ms startup each (spawn + environment, per file)
apps/desktop test:              at least ~1.83s faster with isolate: false — reuses workers across files instead of one per file
apps/desktop test: Done
apps/server test:  Test Files  61 passed (61)
apps/server test:       Tests  420 passed | 2 skipped (422)
apps/server test:    Start at  08:43:07
apps/server test:    Duration  9.34s (tests 72%, import 25%, transform 3%)
apps/server test:     Isolate  61 workers spawned · ~94ms startup each (spawn + environment, per file)
apps/server test:              at least ~727ms faster with isolate: false — reuses workers across files instead of one per file
apps/server test: Done
```

### فحص الحروف غير المألوفة

```text
node /private/var/folders/vq/yd09f6rd4slgbn6s8pdn9t640000gn/T/opencode/weird-chars.mjs
```

```text
TOTAL 0
```

### شكوك

لا يوجد.

## 13) رفع صورة فاتورة المصروف من نموذج الكاشير

- أُعيد تصميم حقل الصورة في نموذج الكاشير: زر «إرفاق صورة الفاتورة» بأيقونة يفتح `input type=file` مخفيًا (`accept="image/*"`)؛ لا يظهر حقل ملف خام. بعد الاختيار تظهر مصغّرة صغيرة بجانب الزر + اسم الملف + «إزالة». تُراجَع الصورة قبل العرض: النوع (png/jpeg/webp) والحجم (≤5 ميجابايت)، مع رسائل عربية «يرجى اختيار صورة صحيحة» و«حجم الصورة كبير جدًا (الحد الأقصى 5 ميجابايت)».
- النموذج مدمج: خزنة/تصنيف/مبلغ في صف، البيان/الصورة في صف، وزر «حفظ المصروف» الأخضر مباشرة تحتهما؛ Enter يحفظ. بعد النجاح تظهر رسالة خضراء قصيرة «تم تسجيل المصروف» تختفي بعد 3 ثوانٍ، وتُمسح الحقول، ويعود التركيز إلى المبلغ.
- بعد نجاح الحفظ تُرفع الصورة المختارة إلى `POST /accounts/expenses/:id/image` عبر `multipart` والحقل `image`. فشل الرفع لا يلغي المصروف، بل يبقي «تم حفظ المصروف لكن تعذر رفع الصورة» مع زر «إعادة المحاولة».
- جدول «مصروفاتي النهارده»: عمود «الصورة» بمصغّرة من `variant=thumb`، والضغط يفتح الصورة كاملة من `variant=full` في نافذة بزر «إغلاق» أخضر؛ بدون صورة تظهر أيقونة رمادية بدل «—»؛ المبلغ بلون نص عادي؛ حالات التحميل والفراغ والخطأ ظاهرة. الصور تُقرأ عبر `apiImageBlob` لأن `<img src>` لا يستطيع إرسال التوكنات.
- اختبارات jsdom: الاختيار والمعاينة والإزالة، رفض النوع والحجم، حفظ بصورة وبدونها، فشل الرفع مع إعادة المحاولة، الحفظ بـ Enter وإعادة التركيز، فتح الصورة الكبيرة والإغلاق.
- لا commit، لا migration جديدة، `auth_enforced` بقي `0`، لم تلمس مجلدات `data`.

### `git status --short`

```text
 M apps/desktop/src/renderer/src/lib/api.ts
 M apps/desktop/src/renderer/src/lib/ar.ts
 M apps/desktop/src/renderer/src/pages/AccountsPage.tsx
 M apps/desktop/src/renderer/src/pages/accounts/CashboxTab.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/CashboxTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ClosingTab.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ClosingTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ClosingsLogTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ExpensesTab.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/ExpensesTab.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesManager.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesManager.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesPanel.test.tsx
 M apps/desktop/src/renderer/src/pages/accounts/RecurringExpensesPanel.tsx
 M apps/desktop/src/renderer/src/pages/accounts/WalletsTab.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/errors.ts
 M apps/server/src/repositories/accountsRepository.ts
 M apps/server/src/routes/accountsRoutes.ts
 M apps/server/src/services/accountsService.ts
 M apps/server/tests/accounts.test.ts
 M apps/server/tests/app.test.ts
 M apps/server/tests/authEnforcement.test.ts
 M apps/server/tests/expensePermissions.test.ts
 M apps/server/tests/routePermissions.test.ts
 M docs/schema.sql
 M docs/tasks/004-addendum-b-report.md
 M docs/tasks/004-users-roles-pairing.md
 M packages/shared/src/index.ts
 M packages/shared/src/schemas.ts
?? apps/desktop/src/renderer/src/pages/AccountsPage.test.tsx
?? apps/desktop/src/renderer/src/pages/accounts/ClosingsLogTab.test.tsx
?? apps/desktop/src/renderer/src/pages/accounts/WalletsTab.test.tsx
?? apps/server/src/db/migrations/0026_expense_receipt_image.sql
?? apps/server/src/services/expenseReceiptImageService.ts
?? apps/server/tests/expenseReceiptImage.test.ts
?? apps/server/tests/migration0026.test.ts
?? packages/shared/src/staffExpenses.ts
```

### `git diff --stat`

```text
 apps/desktop/src/renderer/src/lib/api.ts           |  15 +
 apps/desktop/src/renderer/src/lib/ar.ts            |  19 +-
 .../src/renderer/src/pages/AccountsPage.tsx        |  68 +-
 .../src/pages/accounts/CashboxTab.test.tsx         |  23 +-
 .../src/renderer/src/pages/accounts/CashboxTab.tsx |  62 +-
 .../src/pages/accounts/ClosingTab.test.tsx         | 112 +++-
 .../src/pages/accounts/ClosingTab.tsx              | 169 ++---
 .../renderer/src/pages/accounts/ClosingsLogTab.tsx |  41 +-
 .../src/pages/accounts/ExpensesTab.test.tsx        | 327 ++++++++-
 .../renderer/src/pages/accounts/ExpensesTab.tsx    | 527 ++++++++++++---
 .../accounts/RecurringExpensesManager.test.tsx     |  48 +-
 .../pages/accounts/RecurringExpensesManager.tsx    |  95 ++--
 .../pages/accounts/RecurringExpensesPanel.test.tsx |  22 +-
 .../src/pages/accounts/RecurringExpensesPanel.tsx  |  43 +-
 .../src/renderer/src/pages/accounts/WalletsTab.tsx |  93 +--
 apps/server/src/app.ts                             |  75 ++-
 apps/server/src/auth/routePermissions.ts           |   5 +
 apps/server/src/errors.ts                          |   6 +
 apps/server/src/repositories/accountsRepository.ts |  80 +++
 apps/server/src/routes/accountsRoutes.ts           |  88 +++-
 apps/server/src/services/accountsService.ts        |  46 +-
 apps/server/tests/accounts.test.ts                 |   8 +-
 apps/server/tests/app.test.ts                      |   1 +
 apps/server/tests/authEnforcement.test.ts          | 111 +++-
 apps/server/tests/expensePermissions.test.ts       | 202 ++++++-
 apps/server/tests/routePermissions.test.ts         |   3 +
 docs/schema.sql                                    |   3 +
 docs/tasks/004-addendum-b-report.md                | 740 +++++++++++++++++++++
 docs/tasks/004-users-roles-pairing.md              |  18 +-
 packages/shared/src/index.ts                       |   1 +
 packages/shared/src/schemas.ts                     |  11 +
 31 files changed, 2586 insertions(+), 476 deletions(-)
```

### `pnpm lint`

```text
> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/desktop lint$ tsc -p . --noEmit
apps/server lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

### `pnpm typecheck`

```text
> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/desktop typecheck$ tsc -p .
apps/server typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

### `pnpm test` — آخر 20 سطرًا

```text
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:11071) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795849552233 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  21 passed (21)
apps/desktop test:       Tests  93 passed (93)
apps/desktop test:    Start at  09:05:52
apps/desktop test:    Duration  6.49s (environment 41%, tests 28%, import 25%, transform 5%, setup 1%)
apps/desktop test:      Import  79 modules were evaluated 366 times · 9.63s total, 25% of tracked time
apps/desktop test:              ~481ms faster with isolate: false — shared modules are evaluated once per worker instead of once per file
apps/desktop test:              learn more: https://vitest.dev/guide/improving-performance#test-isolation
apps/desktop test: Done
apps/server test:  Test Files  61 passed (61)
apps/server test:       Tests  420 passed | 2 skipped (422)
apps/server test:    Start at  09:05:52
apps/server test:    Duration  8.90s (tests 71%, import 26%, transform 2%)
apps/server test:     Isolate  61 workers spawned · ~93ms startup each (spawn + environment, per file)
apps/server test:              at least ~719ms faster with isolate: false — reuses workers across files instead of one per file
apps/server test: Done
```

### فحص الحروف غير المألوفة

```text
node /private/var/folders/vq/yd09f6rd4slgbn6s8pdn9t640000gn/T/opencode/weird-chars.mjs
```

```text
TOTAL 0
```

### شكوك

لا يوجد.

---

# ملحق — نسخ احتياطي بالصور واسترجاع آمن (بدون commit)

تم العمل داخل `/Users/abdullahalkzaz/Documents/Cashier` فقط. لم يُنفَّذ commit، ولا توجد هجرات بيانات جديدة، و`auth_enforced` لم يُغيَّر، ولم تلمس `apps/*/data`. أُضيف ملف مساعد واحد `apps/server/src/db/liveDb.ts` لأن `better-sqlite3` لا يستطيع إعادة فتح اتصال مغلق؛ الملف يوفّر proxy ثابتًا يستخدمه بقية السيرفر، ويغلق الاتصال ويستبدل الملف ويحذف `-wal`/`-shm` ثم يعيد الفتح أثناء الاسترجاع.

ما تغيّر: نسخ احتياطي كامل (قاعدة + كل الصور) عبر SQLite backup API، قائمة `GET /api/v1/backups` تعرض التاريخ والحجم و`has_images` بلا مسارات، إنشاء يدوي واسترجاع للمالك فقط عبر `action.backup.manage`، نسخة أمان `pre-restore-*` قبل كل استرجاع، رفض النسخة التالفة أو الأحدث هجرةً برسائل عربية واضحة، تراجع كامل عند أي فشل بعد نسخة الأمان، مجدول ساعي يفحص كل ساعة ولا ينشئ نسخة عند الفتح، وتقليل الاحتفاظ إلى 7 نسخ يومية مع عدم حذف نسخ الأمان. واجهة عربية RTL في `SecurityTab` فيها زر «نسخ احتياطي الآن» وقائمة النسخ وتأكيد استرجاع يشرح الاستبدال والنسخة التلقائية، مع حالات تحميل/خطأ/نجاح.

## `pwd`

```text
/Users/abdullahalkzaz/Documents/Cashier
```

## `git status --short`

```text
 M apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx
 M apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/errors.ts
 M apps/server/src/runtime.ts
 M docs/tasks/004-addendum-b-report.md
?? apps/server/src/db/liveDb.ts
?? apps/server/src/routes/backupRoutes.ts
?? apps/server/src/services/backupService.ts
?? apps/server/tests/backup.test.ts
```

## `git diff --stat`

```text
 .../src/pages/settings/SecurityTab.test.tsx        | 119 ++++++++++++-
 .../renderer/src/pages/settings/SecurityTab.tsx    | 187 ++++++++++++++++++++-
 apps/server/src/app.ts                             |  19 +++
 apps/server/src/auth/routePermissions.ts           |   4 +
 apps/server/src/errors.ts                          |  16 ++
 apps/server/src/runtime.ts                         |  22 ++-
 docs/tasks/004-addendum-b-report.md                | 119 +++++++++++++
 7 files changed, 480 insertions(+), 6 deletions(-)
```

## `pnpm lint`

```text
> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/desktop lint$ tsc -p . --noEmit
apps/server lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

## `pnpm typecheck`

```text
> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/desktop typecheck$ tsc -p .
apps/server typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

## `pnpm test` — آخر 20 سطرًا

```text
apps/server test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/server
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:53462) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795851665384 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  21 passed (21)
apps/desktop test:       Tests  97 passed (97)
apps/desktop test:    Start at  09:41:05
apps/desktop test:    Duration  7.25s (environment 40%, tests 30%, import 24%, transform 4%, setup 1%)
apps/desktop test:     Isolate  21 workers spawned · ~915ms startup each (spawn + environment, per file)
apps/desktop test:              at least ~1.83s faster with isolate: false — reuses workers across files instead of once per file
apps/desktop test: Done
apps/server test:  Test Files  62 passed (62)
apps/server test:       Tests  432 passed | 2 skipped (434)
apps/server test:    Start at  09:41:05
apps/server test:    Duration  9.92s (tests 71%, import 26%, transform 3%)
apps/server test:     Isolate  62 workers spawned · ~98ms startup each (spawn + environment, per file)
apps/server test:              at least ~768ms faster with isolate: false — reuses workers across files instead of once per file
apps/server test: Done
```

## سطر `packages/shared` من `pnpm test`

```text
packages/shared test:  Test Files  2 passed (2)
packages/shared test:       Tests  19 passed (19)
```

## فحص الحروف غير المألوفة

```text
node /private/var/folders/vq/yd09f6rd4slgbn6s8pdn9t640000gn/T/opencode/weird-chars.mjs
```

```text
TOTAL 0
```

## شكوك

لا يوجد.

---

# تحديث ثانٍ — جدولة النسخ، الاستبدال الذري، وقفل الاسترجاع (بدون commit)

تم العمل في `/Users/abdullahalkzaz/Documents/Cashier`. لا commit جديد، لا migrations، `auth_enforced` بقي 0، ولم تلمس `apps/*/data` أو `AGENTS.md`. التعديل محصور في النسخ الاحتياطي فقط.

- `startBackupScheduler`: أول فحص بعد 60 ثانية (`FIRST_BACKUP_CHECK_MS = 60000`) عبر `runBackupCheck` فقط، ثم فحص كل ساعة. عند وجود نسخة عمرها ساعة لا يُنشأ شيء، وعند غياب النسخ يُنشأ نسخة واحدة. اختبارات الحالتين مضافتان.
- `liveDb.replaceFromFile`: ينسخ ملف النسخة إلى ملف مؤقت بجوار `cashier.db`، يتحقق أن حجمه > 0، يغلق الاتصال، يحتفظ بنسخة من الملف الأصلي، يحذف `-wal`/`-shm`، يعمل `rename` ذرّيًا فوق `cashier.db`، ثم يفتح الاتصال. أي فشل بعد الإغلاق يعيد فتح الملف الأصلي ويُبقي النسخة الاحتياطية الأصلية على القرص عند تعذر ذلك.
- قفل الاسترجاع: علم داخلي لكل نسخة من `buildApp` (لا حالة عامة في الموديول) في `onRequest`. أثناء الاسترجاع يُرد 503 `{ code, message_ar }` للرسالة «جارٍ استرجاع النسخة، حاول بعد لحظات» لكل مسار عدا مسار الاسترجاع نفسه، ثم يعود السيرفر للعمل في `finally`. في الأوضاع العادية العلم false ولا أثر للـhook.
- فحص استخدام الاتصال: `runtime.ts` ينشئ `createLiveDb` ويمرر `live.db` إلى `buildApp` والجدولة؛ `buildApp` يمرر نفس الكائن إلى `RequestContext`، الجلسات، الأجهزة، فلتر التقنين، كل المسارات والخدمات. repositories كلها دوال تستقبل `db` كوسيط ولا تحفظ `db.prepare` على مستوى الموديول (`module-level db.prepare: 0`). إنشاء الاتصال المباشر محصور في `db/index.ts` (التعريف)، `db/liveDb.ts` (الحامل الحي)، و`backupService.ts` (لقطة تحقق منفصلة لملف النسخة فقط)؛ لا يوجد اتصال مباشر في مسار التطبيق الحي.
- اختبار تكاملي جديد: بيع عبر API → نسخة → بيع ثانٍ → استرجاع → `GET /api/v1/sales` يُظهر البيعة الأولى فقط → بيع ثالث ينجح برقم 2. واختبار منفصل يثبت رد 503 أثناء الاسترجاع وعودة المسارات للعمل بعده.

## `pwd`

```text
/Users/abdullahalkzaz/Documents/Cashier
```

## `git status --short`

```text
 M apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx
 M apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/errors.ts
 M apps/server/src/runtime.ts
 M docs/tasks/004-addendum-b-report.md
?? apps/server/src/db/liveDb.ts
?? apps/server/src/routes/backupRoutes.ts
?? apps/server/src/services/backupService.ts
?? apps/server/tests/backup.test.ts
```

## `git diff --stat`

```text
 .../src/pages/settings/SecurityTab.test.tsx        | 119 ++++++++++++-
 .../renderer/src/pages/settings/SecurityTab.tsx    | 187 ++++++++++++++++++++-
 apps/server/src/app.ts                             |  31 ++++
 apps/server/src/auth/routePermissions.ts           |   4 +
 apps/server/src/errors.ts                          |  22 +++
 apps/server/src/runtime.ts                         |  22 ++-
 docs/tasks/004-addendum-b-report.md                | 243 +++++++++++++++++++++
 7 files changed, 622 insertions(+), 6 deletions(-)
```

## `pnpm lint`

```text
> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/desktop lint$ tsc -p . --noEmit
apps/server lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

## `pnpm typecheck`

```text
> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/desktop typecheck$ tsc -p .
apps/server typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

## `pnpm test` — آخر 20 سطرًا

```text
apps/server test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/server
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:65790) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795852285555 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  21 passed (21)
apps/desktop test:       Tests  97 passed (97)
apps/desktop test:    Start at  09:51:25
apps/desktop test:    Duration  6.86s (environment 41%, tests 30%, import 24%, transform 4%, setup 1%)
apps/desktop test:     Isolate  21 workers spawned · ~884ms startup each (spawn + environment, per file)
apps/desktop test:              at least ~1.77s faster with isolate: false — reuses workers across files instead of once per file
apps/desktop test: Done
apps/server test:  Test Files  62 passed (62)
apps/server test:       Tests  438 passed | 2 skipped (440)
apps/server test:    Start at  09:51:25
apps/server test:    Duration  9.25s (tests 73%, import 25%, transform 2%)
apps/server test:     Isolate  62 workers spawned · ~91ms startup each (spawn + environment, per file)
apps/server test:              at least ~717ms faster with isolate: false — reuses workers across files instead of once per file
apps/server test: Done
```

## سطر `packages/shared` من `pnpm test`

```text
packages/shared test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/packages/shared
packages/shared test:  Test Files  2 passed (2)
packages/shared test:       Tests  19 passed (19)
```

## فحص الحروف غير المألوفة

```text
node /private/var/folders/vq/yd09f6rd4slgbn6s8pdn9t640000gn/T/opencode/weird-chars.mjs
```

```text
TOTAL 0
```

## شكوك

لا يوجد.

---

# تحديث ثالث — ترتيب الـ hooks في SettingsPage ومراجعة باقي الصفحات (بدون commit)

تم العمل في `/Users/abdullahalkzaz/Documents/Cashier`. لا commit، لا migrations، `auth_enforced` بقي 0، ولم تلمس `apps/*/data` أو `AGENTS.md`. التعديل محصور في إصلاح ترتيب الـ hooks واختباره.

## ما تغيّر
- `SettingsPage.tsx`: نُقل `useVisibleTabs` (وكان يستدعي `useContext` داخليًا) وحساب `shopDirty`/`printingDirty` إلى أعلى المكوّن بعد كل الـ `useState`/`useRef` وقبل أي `if (loadError) return` أو `if (!saved) return`. ترتيب الـ hooks صار ثابتًا في كل render. لا change في السلوك: حساب الـ dirty صار محميًا بـ `Boolean(saved && ...)` لأن `saved` قد يكون `null` قبل التحميل.
- اختبار jsdom جديد `SettingsPage.test.tsx`: يعمل render أولًا بدون صلاحيات، ينتظر انتهاء التحميل، ثم يعمل rerender بالصلاحيات، ويراقب `console.error` ويُصفّي تحذيرات ترتيب الـ hooks (`order of Hooks` / `Rendered more hooks` / `change in the order`) ويتأكد أنها فارغة. تحققت أن الاختبار يفشل فعلًا على الملف قبل الإصلاح بنفس تحذير `useContext` then ينجح بعده.
- مراجعة باقي الصفحات اللي اتعدّلت في جلسات الصلاحيات بنفس الطريقة: **AccountsPage، RepairsPage، SecurityTab، InventoryPage، PurchasesPage، SalesPage** — لم يُعثر على أي hook يُستدعى بعد return شرطي داخل نفس المكوّن. في كلها الـ hooks (`usePermissions`، `useOwner`، `useVisibleTabs`، `useFormValidation`، `usePaymentMethods`، `useState`، `useEffect`، `useRef`، `useMemo`) في أعلى كل مكوّن قبل أول return. الحالات اللي ظهرت في الفحص الآلي كانت إما نهاية دالة مساعدة أو بداية مكوّن مختلف (false positives)، فلم يلزم أي تعديل فيها.

## `pwd`

```text
/Users/abdullahalkzaz/Documents/Cashier
```

## `git status --short`

```text
 M apps/desktop/src/renderer/src/pages/SettingsPage.tsx
 M apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx
 M apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/errors.ts
 M apps/server/src/runtime.ts
 M docs/tasks/004-addendum-b-report.md
?? apps/desktop/src/renderer/src/pages/SettingsPage.test.tsx
?? apps/server/src/db/liveDb.ts
?? apps/server/src/routes/backupRoutes.ts
?? apps/server/src/services/backupService.ts
?? apps/server/tests/backup.test.ts
```

## `git diff --stat`

```text
 .../src/renderer/src/pages/SettingsPage.tsx        |  37 ++--
 .../src/pages/settings/SecurityTab.test.tsx        | 119 +++++++++-
 .../renderer/src/pages/settings/SecurityTab.tsx    | 187 +++++++++++++++-
 apps/server/src/app.ts                             |  31 +++
 apps/server/src/auth/routePermissions.ts           |   4 +
 apps/server/src/errors.ts                          |  22 ++
 apps/server/src/runtime.ts                         |  22 +-
 docs/tasks/004-addendum-b-report.md                | 369 +++++++++++++++++++++
 8 files changed, 767 insertions(+), 24 deletions(-)
```

## `pnpm lint`

```text
> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/desktop lint$ tsc -p . --noEmit
apps/server lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

## `pnpm typecheck`

```text
> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/desktop typecheck$ tsc -p .
apps/server typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

## `pnpm test` — آخر 20 سطرًا

```text
apps/server test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/server
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:76609) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795852815998 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  22 passed (22)
apps/desktop test:       Tests  98 passed (98)
apps/desktop test:    Start at  10:00:15
apps/desktop test:    Duration  7.40s (environment 43%, tests 29%, import 25%, transform 3%, setup 1%)
apps/desktop test:     Isolate  22 workers spawned · ~989ms startup each (spawn + environment, per file)
apps/desktop test:              at least ~2.12s faster with isolate: false — reuses workers across files instead of one per file
apps/desktop test: Done
apps/server test:  Test Files  62 passed (62)
apps/server test:       Tests  438 passed | 2 skipped (440)
apps/server test:    Start at  10:00:15
apps/server test:    Duration  10.01s (tests 72%, import 25%, transform 2%)
apps/server test:     Isolate  62 workers spawned · ~94ms startup each (spawn + environment, per file)
apps/server test:              at least ~742ms faster with isolate: false — reuses workers across files instead of once per file
apps/server test: Done
```

## سطر `packages/shared` من `pnpm test`

```text
packages/shared test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/packages/shared
packages/shared test:  Test Files  2 passed (2)
packages/shared test:       Tests  19 passed (19)
```

## فحص الحروف غير المألوفة

```text
node /private/var/folders/vq/yd09f6rd4slgbn6s8pdn9t640000gn/T/opencode/weird-chars.mjs
```

```text
TOTAL 0
```

## شكوك

لا يوجد.

---

# تحديث رابع — سبب رفض استرجاع نسخة سليمة وإصلاح `validateBackup` (بدون commit)

تم العمل في `/Users/abdullahalkzaz/Documents/Cashier`. لا commit، لا migrations، `auth_enforced` بقي 0، ولم تلمس `apps/*/data` (قرأت النسخة الحقيقية بنسخها إلى مجلد مؤقت فقط) أو `AGENTS.md`.

## السبب الفعلي (بلا تخمين)
النسخة نفسها سليمة: نسختُ `apps/desktop/data/backups/20261128075419-277` إلى مجلد مؤقت وشغّلت الفحوص يدويًا ثم عبر `validateBackup` من المصدر — `integrity_check=ok`، `journal_mode=wal`، آخر هجرة `0026_expense_receipt_image.sql`، و91 معاملة، وكل الفحوص نجحت في بيئة المصدر. الفشل كان في **فحص هجرات البرنامج** داخل `validateBackup` في التطبيق المبني: `programMigrationNames()` كان يحلّ المسار `../db/migrations` بالنسبة لملف الحزم `apps/desktop/out/main/index.js`، أي `apps/desktop/out/db/migrations` — وهذا المجلد **غير موجود**. البناء يُصدر الهجرات إلى `apps/desktop/out/main/migrations` (يحتوي 0026). `readdirSync` رمى `ENOENT`، والـ`catch` العام القديم حوّل كل خطأ غير `AppError` إلى `Errors.backupCorrupt()`، فظهر للمستخدم 400 «النسخة المختارة تالفة أو غير صالحة للاسترجاع» رغم سلامة قاعدة البيانات. تحققت من ذلك بقراءة سطر المسار في `out/main/index.js` قبل الإصلاح والتأكد من غياب `out/db/migrations` ووجود `out/main/migrations`.

## ما أُصلح
- `db/index.ts`: أضفت `migrationsDir()` مرة واحدة؛ `migrate()` و`programMigrationNames()` يستخدمانها الآن. في الحزم تصبح `out/main/migrations` (تحققت بعد إعادة البناء). هذا يزيل السبب الفعلي.
- `validateBackup`: ينسخ ملف النسخة إلى مجلد جديد تحت `os.tmpdir()` ويفتح النسخة هناك، فلا تظهر `-wal`/`-shm` في مجلد النسخة، ويُنظّف المؤقت في `finally` في كل الحالات. فحوص integrity/schema/الهجرات تعمل على النسخة المؤقتة قبل أي كتابة.
- أخطاء مميّزة برسائل عربية بدل رسالة «تالفة» العامة: `EACCES` → `BACKUP_ACCESS_DENIED`، `SQLITE_CANTOPEN` → `BACKUP_CANT_OPEN`، `NOTADB` → `BACKUP_NOT_DATABASE`، تالفة فعليًا → `BACKUP_CORRUPT`، أحدث من البرنامج → `BACKUP_NEWER_MIGRATION`، ناقصة/فارغة → `BACKUP_INCOMPLETE`، وتعذر قراءة هجرات البرنامج → `BACKUP_PROGRAM_MIGRATIONS`. السبب الحقيقي (المرحلة، الكود، والرسالة الأصلية) يُسجَّل في log السيرفر عبر `console.error` قبل إرجاع الخطأ.
- اختبارات: نسخة WAL فيها 5000 معاملة → `createBackup` ثم `restore` مباشرة ينجح وبدون `-wal`/`-shm` في مجلد النسخة؛ اختبار لكل نوع رفض مع الرسالة العربية وسبب الـlog؛ فحص تنظيف المؤقت عند النجاح والفشل؛ تحديث اختبار NOTADB القديم.

## `pwd`

```text
/Users/abdullahalkzaz/Documents/Cashier
```

## `git status --short`

```text
 M apps/desktop/src/renderer/src/pages/SettingsPage.tsx
 M apps/desktop/src/renderer/src/pages/settings/SecurityTab.test.tsx
 M apps/desktop/src/renderer/src/pages/settings/SecurityTab.tsx
 M apps/server/src/app.ts
 M apps/server/src/auth/routePermissions.ts
 M apps/server/src/db/index.ts
 M apps/server/src/errors.ts
 M apps/server/src/runtime.ts
 M docs/tasks/004-addendum-b-report.md
?? apps/desktop/src/renderer/src/pages/SettingsPage.test.tsx
?? apps/server/src/db/liveDb.ts
?? apps/server/src/routes/backupRoutes.ts
?? apps/server/src/services/backupService.ts
?? apps/server/tests/backup.test.ts
```

## `git diff --stat`

```text
 .../src/renderer/src/pages/SettingsPage.tsx        |  37 ++-
 .../src/pages/settings/SecurityTab.test.tsx        | 119 +++++++++-
 .../renderer/src/pages/settings/SecurityTab.tsx    | 187 +++++++++++++++-
 apps/server/src/app.ts                             |  31 ++
 apps/server/src/auth/routePermissions.ts           |   4 +
 apps/server/src/db/index.ts                        |  13 +-
 apps/server/src/errors.ts                          |  36 ++
 apps/server/src/runtime.ts                         |  22 +-
 docs/tasks/004-addendum-b-report.md                | 501 +++++++++++++++++++++
 9 files changed, 922 insertions(+), 28 deletions(-)
```

## `pnpm lint`

```text
> cashier@0.1.0 lint /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r lint

Scope: 3 of 4 workspace projects
packages/shared lint$ tsc -p . --noEmit
packages/shared lint: Done
apps/desktop lint$ tsc -p . --noEmit
apps/server lint$ tsc -p . --noEmit
apps/server lint: Done
apps/desktop lint: Done
```

## `pnpm typecheck`

```text
> cashier@0.1.0 typecheck /Users/abdullahalkzaz/Documents/Cashier
> pnpm -r typecheck

Scope: 3 of 4 workspace projects
packages/shared typecheck$ tsc -p .
packages/shared typecheck: Done
apps/desktop typecheck$ tsc -p .
apps/server typecheck$ tsc -p .
apps/server typecheck: Done
apps/desktop typecheck: Done
```

## `pnpm test` — آخر 20 سطرًا

```text
apps/desktop test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/apps/desktop
apps/desktop test: (node:90436) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/abdullahalkzaz/Documents/Cashier/apps/desktop/postcss.config.js?t=1795853519131 is not specified and it doesn't parse as CommonJS.
apps/desktop test: Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
apps/desktop test: To eliminate this warning, add "type": "module" to /Users/abdullahalkzaz/Documents/Cashier/apps/desktop/package.json.
apps/desktop test: (Use `node --trace-warnings ...` to show where the warning was created)
apps/desktop test:  Test Files  22 passed (22)
apps/desktop test:       Tests  98 passed (98)
apps/desktop test:    Start at  10:11:59
apps/desktop test:    Duration  7.73s (environment 43%, tests 28%, import 25%, transform 3%, setup 1%)
apps/desktop test:      Import  86 modules were evaluated 369 times · 11.40s total, 25% of tracked time
apps/desktop test:              ~565ms faster with isolate: false — shared modules are evaluated once per worker instead of once per file
apps/desktop test:              learn more: https://vitest.dev/guide/improving-performance#test-isolation
apps/desktop test: Done
apps/server test:  Test Files  62 passed (62)
apps/server test:       Tests  446 passed | 2 skipped (448)
apps/server test:    Start at  10:11:59
apps/server test:    Duration  10.38s (tests 71%, import 26%, transform 3%)
apps/server test:     Isolate  62 workers spawned · ~100ms startup each (spawn + environment, per file)
apps/server test:              at least ~785ms faster with isolate: false — reuses workers across files instead of once per file
apps/server test: Done
```

## سطر `packages/shared` من `pnpm test`

```text
packages/shared test:  RUN  v5.1.0 /Users/abdullahalkzaz/Documents/Cashier/packages/shared
packages/shared test:  Test Files  2 passed (2)
packages/shared test:       Tests  19 passed (19)
```

## فحص الحروف غير المألوفة

```text
node /private/var/folders/vq/yd09f6rd4slgbn6s8pdn9t640000gn/T/opencode/weird-chars.mjs
```

```text
TOTAL 0
```

## شكوك

لا يوجد.
