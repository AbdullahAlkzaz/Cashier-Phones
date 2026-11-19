# تقرير Phase 1 — Embedded Fastify Server Lifecycle

التاريخ: 2026-11-18

## 1. ملخص التنفيذ

تم اعتماد وتنفيذ Option A: تشغيل Fastify داخل Electron Main Process على جهاز الكاشير.

النتيجة:

- Electron يبدأ Fastify قبل إنشاء BrowserWindow.
- الواجهة لا تُفتح إذا فشل بدء الخادم.
- تم فصل server runtime عن نقطة التشغيل المستقلة.
- تم الحفاظ على API الحالية وHooks وPlugins والمصادقة كما هي.
- تم منع تشغيل أكثر من Server Instance داخل العملية.
- تم تنفيذ graceful shutdown: Fastify أولًا، ثم SQLite.
- تم رفض 0.0.0.0 و:: وأي عنوان غير محدد أو غير IP.
- تم اختيار private LAN IPv4 تلقائيًا عند عدم تحديد CASHIER_HOST.
- في الإنتاج يستخدم SQLite مسار app.getPath("userData")/data/cashier.db.
- في التطوير يبقى المسار الافتراضي ./data، أو CASHIER_DATA_DIR إن حُدد.
- لم يبدأ Phase 2 ولم تُنفذ أي وحدة تجارية.

## 2. المعمارية قبل وبعد

### قبل

- apps/server/src/index.ts يفتح SQLite، يطبق migration، يبني Fastify، ثم يستمع.
- apps/desktop/src/main/index.ts ينشئ BrowserWindow فقط.
- pnpm dev كان يشغل server وdesktop كعمليتين منفصلتين.
- Renderer يعتمد على عنوان ثابت افتراضيًا: http://127.0.0.1:4800.

### بعد

- apps/server/src/runtime.ts يملك startServer وstopServer وisServerRunning.
- apps/server/src/index.ts أصبح wrapper للتطوير المستقل فقط.
- Electron Main ينتظر app.whenReady، يبدأ runtime، يضبط CASHIER_API، ثم ينشئ BrowserWindow.
- pnpm dev يشغل desktop فقط؛ desktop يشغّل Fastify المدمج.
- pnpm dev:server ما زال متاحًا لتشغيل الخادم مستقلًا أثناء التطوير.
- Renderer ما زال يضيف x-access-key وx-owner-token بالطريقة السابقة، دون وضع أسرار في Renderer.

## 3. الملفات الجديدة والمعدلة

### ملفات جديدة

- apps/server/src/runtime.ts: إدارة runtime وstart/stop وsingleton guard وcleanup.
- apps/server/tests/runtime.test.ts: اختبارات lifecycle وAPI ورفض wildcard واختيار LAN address.
- REPORT-PHASE-1-EMBEDDED-SERVER-AR.md: هذا التقرير.

### ملفات معدلة

- apps/server/src/config.ts: اختيار private LAN IPv4، رفض wildcard والعناوين غير IP، ودعم overrides لمسار البيانات والمنفذ والعنوان.
- apps/server/src/index.ts: استخدام runtime المشترك مع SIGINT/SIGTERM.
- apps/desktop/src/main/index.ts: boot قبل BrowserWindow، startup failure، graceful quit، ومنع تكرار النافذة.
- package.json: pnpm dev أصبح desktop المدمج فقط.
- README.md: توثيق الخادم المدمج وسياسة العنوان.

لم تتغير قاعدة البيانات أو schema أو migrations أو بروتوكول المصادقة.

## 4. كيفية بدء الخادم وإغلاقه

### البدء

1. Electron ينتظر app.whenReady().
2. يحدد data directory:
   - production: path.join(app.getPath("userData"), "data").
   - development: CASHIER_DATA_DIR أو ./data.
3. يستدعي startServer.
4. runtime يحمّل config، يفتح SQLite، يطبق migrations الموجودة، يبني Fastify، ويسمع على العنوان المحدد.
5. بعد نجاح listen فقط يتم ضبط CASHIER_API وإنشاء BrowserWindow.

startServer يعيد نفس Promise/instance عند وجود startup جارٍ، ويعيد نفس instance عند التشغيل السابق؛ لذلك لا تنشأ نسختان بسبب تكرار أحداث Electron.

### الإغلاق

- before-quit يمنع الإغلاق الأول مؤقتًا.
- stopServer ينتظر startup الجاري إن وجد.
- يغلق Fastify أولًا، ما يسمح بإنهاء الطلبات النشطة.
- يغلق SQLite بعد انتهاء Fastify.
- يعاد استدعاء app.quit() مرة واحدة بعد اكتمال الإغلاق.
- window-all-closed لا يكرر منطق الإغلاق؛ يستدعي app.quit فقط على الأنظمة غير macOS.

## 5. تحديد عنوان LAN

في apps/server/src/config.ts:

- CASHIER_HOST المحدد يدويًا يجب أن يكون IP محددًا.
- يتم رفض 0.0.0.0 و:: والقيمة الفارغة وأسماء المضيفين.
- عند عدم وجود CASHIER_HOST، يبحث النظام عن private IPv4 من:
  - 10.0.0.0/8
  - 172.16.0.0/12
  - 192.168.0.0/16
- يتم تجاهل loopback والعناوين العامة وlink-local.
- إذا لم يوجد عنوان LAN آمن، يفشل startup برسالة ويمنع فتح الواجهة.

تم الحفاظ على CASHIER_ACCESS_KEY وآلية التحقق الحالية داخل Fastify دون تغيير.

## 6. مسار قاعدة البيانات

### الإنتاج

app.getPath("userData")/data/cashier.db

هذا يمنع وضع قاعدة البيانات داخل مجلد التثبيت أو app.asar.

### التطوير

- CASHIER_DATA_DIR إذا كان محددًا.
- وإلا ./data كما كان في التشغيل المستقل.
- الاختبارات تستخدم :memory: فقط.

لا توجد migration أو عملية نقل بيانات ضمن هذه المرحلة، ولم يتغير موقع بيانات التطوير الافتراضي.

## 7. Startup Failure

عند فشل config أو فتح SQLite أو migration أو Fastify listen:

- لا يتم إنشاء BrowserWindow.
- يتم تنظيف Fastify إن كان قد بدأ.
- يتم إغلاق SQLite.
- يُسجل خطأ مختصر دون كلمات سر أو access keys.
- تعرض Electron رسالة عربية: تعذر تشغيل خادم النظام. لن يتم فتح الواجهة.
- ينتهي التطبيق بحالة فشل.
- لا توجد محاولات restart تلقائية غير محدودة.

## 8. الاختبارات ونتائجها

### ناجح

- pnpm --filter @cashier/server test: نجح، 2 test files و13 tests passed.
- pnpm lint: نجح.
- pnpm typecheck: نجح.
- pnpm test: نجح:
  - shared: 5 tests.
  - server: 13 tests.
  - desktop: script الحالي يطبع no desktop tests yet.

اختبارات runtime تغطي بدء runtime، عدم إنشاء instance ثانية، استمرار health وsetup/status API، إغلاق Fastify وSQLite، رفض 0.0.0.0، فشل listen وتنظيف الموارد، واختيار private LAN IP وتجاهل public IP.

### غير قابل للاختبار في البيئة الحالية

لم يمكن إجراء listen TCP حقيقي أو تشغيل Electron فعليًا؛ sandbox يمنع فتح sockets حتى على 127.0.0.1 ويعيد EPERM. لذلك استخدمت اختبارات lifecycle listener غير شبكي لقياس start/stop/failure دون تجاوز قيد البيئة.

لم يتم الادعاء باختبار Electron GUI أو LAN بين جهازين. يلزم تشغيل نسخة Electron حقيقية وفتح منفذ على جهاز مناسب للتحقق النهائي من BrowserWindow وpreload وRenderer API والاتصال من Repair PC وfirewall وتغير عناوين الشبكة وgraceful shutdown أثناء طلب HTTP حقيقي.

## 9. المخاطر والنواقص المتبقية

- لا يوجد packaging/installer فعلي بعد، لذلك يجب التحقق من تضمين server runtime وbetter-sqlite3 في artifact النهائي.
- apps/desktop لا يملك اختبارات Electron فعلية.
- pnpm test لا يختبر BrowserWindow أو preload.
- اختيار LAN يعتمد على private IPv4؛ الشبكات التي تستخدم IPv6 أو عنوانًا غير RFC1918 ستتوقف حتى يُحدد CASHIER_HOST يدويًا.
- لا توجد آلية لاختيار واجهة LAN متعددة؛ أول private IPv4 هو المختار.
- لا يوجد health handshake من Renderer بعد boot، رغم أن BrowserWindow لا ينشأ قبل نجاح listen.
- ما زال @fastify/rate-limit غير مستخدم؛ هذه ليست جزءًا من Phase 1 ولم يتغير سلوك auth.
- لا توجد طباعة أو backup أو وحدات تجارية ضمن هذه المرحلة.

## 10. قرار يحتاج موافقة المالك

لا يوجد قرار جديد يحتاج موافقة لتنفيذ Phase 1؛ تم تطبيق Option A الذي اعتمده الطلب.

يلزم قبل الإنتاج فقط اعتماد سياسة packaging والتوزيع، خصوصًا تضمين runtime وnative SQLite addon، وإجراء اختبار فعلي على Cashier PC وRepair PC داخل LAN.

## 11. التغييرات والنطاق

تم تعديل الملفات المذكورة في هذا التقرير فقط. لم تُغيّر schema أو migrations أو بيانات المستخدم أو credentials أو Git state. لم تُثبت dependencies ولم تبدأ Phase 2.

