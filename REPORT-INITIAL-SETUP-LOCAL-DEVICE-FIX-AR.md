# تقرير إصلاح الإعداد الأولي من جهاز الكاشير

## السبب الفعلي

رسالة الخطأ صادرة من:

- `apps/server/src/errors.ts` — الخطأ `LOCAL_ONLY`.
- `apps/server/src/app.ts` — فحص `POST /api/v1/setup`.

واجهة Electron لا تتصل دائمًا بـ loopback. عند بدء الخادم المدمج، يربط Fastify نفسه بعنوان LAN محدد حسب سياسة المشروع، ثم يضع Main Process العنوان الناتج في `CASHIER_API`. لذلك يصل طلب Renderer إلى عنوان LAN، ويظهر في Fastify بعنوان شبكة الجهاز، مثل عنوان LAN أو صيغة IPv4-mapped، وليس بالضرورة `127.0.0.1`.

الفحص السابق كان يعتمد على `request.ip` فقط عبر `isLoopback()`. لذلك صُنّف طلب Electron المحلي كطلب بعيد، رغم أنه صادر من نافذة Cashier على نفس الجهاز.

`Origin` و`Host` لا يوفران إثباتًا كافيًا لهوية Electron: Origin قد يكون `file://` أو عنوان التطوير، وHost يصف وجهة الاتصال لا مصدره. كما أن `x-device-name` قابل للتزوير ولا يصلح كإثبات أمني.

## الحل المنفذ

تم تعديل:

- `apps/desktop/src/main/index.ts`
- `apps/desktop/src/preload/index.ts`
- `apps/desktop/src/renderer/src/global.d.ts`
- `apps/desktop/src/renderer/src/lib/api.ts`
- `apps/server/src/config.ts`
- `apps/server/src/app.ts`
- `apps/server/src/runtime.ts`
- `apps/server/tests/app.test.ts`
- `REPORT-INITIAL-SETUP-LOCAL-DEVICE-FIX-AR.md`

التدفق الجديد:

1. يولد Electron Main token عشوائيًا قويًا في الذاكرة عند تشغيل العملية.
2. يمرر Main token إلى `startServer`، ومنه إلى Fastify فقط.
3. يمرر Main token إلى Preload بعد بدء الخادم وقبل إنشاء BrowserWindow.
4. يضيف Renderer token إلى `POST /api/v1/setup` فقط عبر header:
   `x-cashier-local-token`.
5. يقبل الخادم الإعداد إذا كان الطلب loopback، أو إذا تطابق token مع token الموجود في Main Process.
6. أي جهاز LAN لا يملك token يُرفض، وكذلك token الخاطئ يُرفض.

الـ token لا يُخزن في قاعدة البيانات ولا يُسجل في السجلات ولا يُستخدم لبقية API. حماية LAN access key وبقية العمليات لم تتغير.

## الاختبارات

تمت إضافة اختبار تكامل يعالج الحالتين:

- طلب من عنوان LAN مع token خاطئ — مرفوض `403`.
- طلب من عنوان LAN مع token مولد للخادم — ناجح `201`.

كما بقي اختبار loopback المحلي الموجود ناجحًا، واختبار رفض الإعداد من LAN دون token ناجحًا.

النتائج:

- `pnpm lint` — ناجح.
- `pnpm typecheck` — ناجح.
- `pnpm test` — ناجح: 5 ملفات، 31 اختبارًا.
- `pnpm dev` — بنى Main وPreload بنجاح، ثم تعذر تشغيل خادم Vite بسبب قيد البيئة:

```text
EPERM: operation not permitted 127.0.0.1:5173
```

هذا القيد يمنع فتح listener في بيئة الفحص، وليس فشلًا في فحص الإعداد أو Fastify. لم تُحذف قاعدة البيانات ولم تُعد تهيئتها ولم تتغير بيانات المستخدم.

## النطاق

لم تبدأ أي Phase جديدة، ولم تتغير صلاحيات العمليات الأخرى أو بروتوكول LAN access key أو قاعدة البيانات.
