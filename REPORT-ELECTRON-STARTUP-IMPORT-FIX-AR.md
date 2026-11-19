# تقرير إصلاح بدء Electron واستيراد الحزمة المشتركة

## السبب الفعلي

الملف `packages/shared/src/money.ts` موجود فعلًا، لذلك المشكلة ليست ملفًا مفقودًا.

المشكلة كانت في مسار التشغيل التالي:

1. `packages/shared/package.json` يعرّف `main` و`types` على `./src/index.ts`.
2. `packages/shared/src/index.ts` يستخدم استيرادات ESM امتداداتها محذوفة: `./money` و`./tax` و`./schemas`.
3. `apps/desktop/src/main/index.ts` يستورد Runtime الخادم، والذي يستورد `@cashier/shared`.
4. `externalizeDepsPlugin()` كان يعامل `@cashier/shared` كاعتماد خارجي في Main Process.
5. عند التشغيل حاول Node/Electron تحميل مصدر TypeScript مباشرة، ففشل في حل `packages/shared/src/money` وظهر `ERR_MODULE_NOT_FOUND`.

إذًا السبب هو externalization لحزمة workspace المصدرية، مع استيرادات TypeScript امتداداتها غير موجودة وقت تشغيل Node، وليس نقص ملف أو تكرار تعريفات المال/الضريبة.

## الحل

تم تعديل:

- `apps/desktop/electron.vite.config.ts`

وأصبحت `@cashier/shared` مستثناة من `externalizeDepsPlugin` في Main Process:

```ts
externalizeDepsPlugin({ exclude: ["@cashier/shared"] })
```

بهذا يتم تحويل وضم مصدر الحزمة المشتركة داخل Main bundle، مع الحفاظ على تعريف واحد لـ `money` و`tax` واستمرار مشاركة الحزمة بين Desktop وServer.

كما تم تثبيت Vite Renderer في التطوير على `127.0.0.1` بدل `::1` لتجنب فشل IPv6 loopback في البيئة الحالية. هذا لا يغيّر ربط Fastify أو سياسة LAN.

لم تتم إضافة Dependencies، ولم يتغير منطق المشتريات أو المخزون أو قاعدة البيانات.

## الملفات التي فُحصت

- `AGENTS.md`
- `packages/shared/src/index.ts`
- `packages/shared/src/money.ts`
- `packages/shared/src/tax.ts`
- `packages/shared/src/schemas.ts`
- `packages/shared/package.json`
- `packages/shared/tsconfig.json`
- `apps/desktop/src/main/index.ts`
- `apps/server/src/runtime.ts`
- `apps/server/src/index.ts`
- `apps/desktop/electron.vite.config.ts`
- `apps/desktop/tsconfig.json`
- `tsconfig.base.json`
- ملفات `package.json` وWorkspace ذات الصلة.

## نتائج التحقق

- `pnpm lint` — ناجح.
- `pnpm typecheck` — ناجح.
- `pnpm test` — ناجح: 5 ملفات و30 اختبارًا، دون تغيير قاعدة بيانات المستخدم.
- `pnpm --filter @cashier/desktop build` — ناجح.
- تم التحقق من وجود `computeInvoiceTotals` داخل `apps/desktop/out/main/index.js`، ما يؤكد تضمين الحزمة المشتركة في Main bundle.

## قيد بيئة التشغيل

بعد إصلاح الاستيراد، بدأ Electron Vite في بناء Main Process بنجاح، لكن `pnpm dev` لم يستطع فتح خادم Vite بسبب منع البيئة إنشاء TCP listener:

```text
Error: listen EPERM: operation not permitted 127.0.0.1:5173
```

لذلك لم يمكن فتح نافذة Electron فعليًا داخل هذه البيئة المقيدة. الخطأ المتبقي بيئي متعلق بصلاحية الشبكة، وليس `ERR_MODULE_NOT_FOUND` أو خطأ في الحزمة المشتركة.
