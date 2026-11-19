# تقرير إصلاح الصور وصلاحية المالك والإشعارات

## 1. السبب الفعلي لخطأ صورة المنتج عند التعديل

كان نموذج التعديل يُفتح مباشرة، ثم يرسل طلب `PATCH /api/v1/products/:id` الذي يتضمن `cost_price` و`sale_price`، وبعده `POST /api/v1/products/:id/image` بصيغة Multipart. كلا المسارين محمي بصلاحية المالك، لكن النموذج لم يضمن وجود جلسة مالك قبل فتحه؛ لذلك كان الخادم يعيد `OWNER_REQUIRED`، بينما كانت الواجهة تعرضه للمستخدم كفشل اتصال عام في بعض الحالات.

تم إصلاح ذلك من خلال:

- بوابة تحقق مالك مشتركة قبل فتح نموذج المنتج أو فاتورة الشراء.
- تمرير التعديل ورفع الصورة وحذفها عبر جلسة المالك الحالية.
- الاحتفاظ برفع الصورة باستخدام Multipart field باسم `image` دون تعيين `Content-Type` يدويًا، حتى يضيف المتصفح boundary الصحيح.
- عدم حذف الصورة القديمة إلا بعد نجاح تحويل WebP وتحديث مسارات المنتج؛ عند فشل العملية تبقى الصورة القديمة.
- تسجيل تفاصيل آمنة في Console لطلبات API الفاشلة دون طباعة كلمات المرور أو قيم Tokens.

الاختبار الموجود في `apps/server/tests/inventory.test.ts` تحقق فعليًا من تعديل المنتج، الرفع، الاستبدال، القراءة، الحذف، وبقاء الصورة عند تعديل البيانات.

## 2. نافذة تحقق المالك

أصبحت نافذة مستقلة مركزية تظهر قبل الإجراءات المحمية. لا توجد حقول كلمة مرور داخل نماذج المنتجات أو المشتريات. بعد نجاح التحقق تغلق النافذة ويفتح الإجراء المطلوب، والجلسة لا تُخزن في Local Storage.

مدة الجلسة وإغلاقها ما زالا من الخادم: 10 دقائق من عدم النشاط، مع زر إغلاق يدوي في القائمة الجانبية. الخادم يحافظ على حد 5 محاولات ثم قفل دقيقة. أضيفت `attempts_remaining` إلى رد خطأ كلمة المرور فقط لعرض العدد الذي يقرره الخادم داخل النافذة.

## 3. نظام الإشعارات والأصوات

أضيف `ToastProvider` مركزي مع قائمة مرتبة، منع تكرار الرسالة، إغلاق يدوي، شريط مدة، وألوان وأيقونات Lucide لأنواع النجاح والخطأ والتحذير والمعلومة. مدد العرض الافتراضية: 3 و6 و5 و4 ثوانٍ على الترتيب، مع دعم الإشعار المستمر للأخطاء التي تحتاج تدخلًا.

أضيفت أصوات محلية عبر Web Audio API دون روابط أو خدمات خارجية: نغمة نجاح، نغمتان للخطأ، ونغمة تحذير، بينما لا يصدر المعلومة صوتًا افتراضيًا. يمكن تفعيل الصوت وكتمه وتغيير مستوى الصوت وتجربة النغمات من صفحة الإعدادات. لا تُستدعى الأصوات من البحث أو تغيير الحقول.

## 4. الملفات المعدلة أو المضافة

- `apps/server/src/app.ts`
- `apps/server/src/auth/ownerSession.ts`
- `apps/server/src/errors.ts`
- `apps/desktop/src/renderer/src/App.tsx`
- `apps/desktop/src/renderer/src/lib/api.ts`
- `apps/desktop/src/renderer/src/lib/useOwner.tsx`
- `apps/desktop/src/renderer/src/lib/notificationSound.ts`
- `apps/desktop/src/renderer/src/components/Toast.tsx`
- `apps/desktop/src/renderer/src/components/OwnerUnlock.tsx`
- `apps/desktop/src/renderer/src/pages/InventoryPage.tsx`
- `apps/desktop/src/renderer/src/pages/PurchasesPage.tsx`
- `apps/desktop/src/renderer/src/pages/SalesPage.tsx`
- `apps/desktop/src/renderer/src/pages/HomePage.tsx`
- `apps/desktop/src/renderer/src/index.css`

## 5. التحقق

- `pnpm typecheck`: نجح.
- `pnpm lint`: نجح.
- `pnpm test`: نجح؛ 5 اختبارات shared و34 اختبار خادم.
- `pnpm --filter @cashier/desktop build`: نجح.
- اختبار رفع الصور واستبدالها وحذفها تم عبر Fastify/SQLite/Sharp في بيئة اختبار معزولة.
- `pnpm dev`: فشل قبل تشغيل Electron بسبب قيد البيئة على فتح `127.0.0.1:5173` (`listen EPERM`)، بعد نجاح بناء Main وPreload. لذلك لم أدّعِ نجاح رحلة Electron اليدوية. يلزم على جهاز التشغيل تجربة: فتح التطبيق، فتح نموذج تعديل منتج، إدخال كلمة المالك، إضافة صورة، استبدالها، ثم حذفها.

لم تُضف Migration ولم تتغير قاعدة البيانات أو العملة أو SKU.
