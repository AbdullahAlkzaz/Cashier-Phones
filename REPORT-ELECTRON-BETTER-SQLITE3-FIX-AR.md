# تقرير إصلاح تحميل better-sqlite3 داخل Electron Main

## السبب

`better-sqlite3@13.2.0` موجود في pnpm store، وملف macOS Apple Silicon موجود في:

```text
node_modules/.pnpm/better-sqlite3@13.2.0/node_modules/better-sqlite3/prebuilds/darwin-arm64.node
```

لكن Electron Vite كان يضمّن كود `better-sqlite3` داخل Main bundle. عندها أصبح `__dirname` داخل `apps/desktop/out/main`، واحتسب loader المسار النسبي الافتراضي كالتالي:

```text
apps/desktop/out/build/Release/better_sqlite3.node
```

هذا المسار لا يحتوي native addon. الخطأ لم يكن بسبب غياب الملف الأصلي أو بسبب تغيير في SQLite، بل بسبب bundling لمكتبة native تعتمد على مسارات package وقت التشغيل.

## الحل المنفذ

تم تعديل:

- `apps/desktop/electron.vite.config.ts`
- `apps/desktop/package.json`
- `pnpm-lock.yaml`

التغييرات:

1. إبقاء `@cashier/shared` داخل Main bundle كما هو مطلوب للاستيرادات المصدرية.
2. إضافة `better-sqlite3` إلى `include` في `externalizeDepsPlugin`، حتى لا يتم تضمين كوده داخل `out/main`.
3. إعلان `better-sqlite3@^13.2.0` كاعتماد مباشر لـ Desktop. هذا ليس Dependency جديدًا للمشروع؛ هو نفس الاعتماد الموجود أصلًا في Server، لكنه أصبح معلنًا في الحزمة التي تشغّل native addon فعليًا.
4. تحديث lockfile بما يطابق الاعتماد المباشر.

بهذا يحل Electron الحزمة من package path الحقيقي، ويختار prebuild حسب `process.platform` و`process.arch` بدل البحث من مجلد build الناتج.

لم يتغير `apps/server/src/db/index.ts`، ولا منطق SQLite أو المشتريات أو المبيعات، ولم يتم نسخ أي ملف native إلى `out`.

## توافق المنصة

- Electron: `45.3.3`
- better-sqlite3: `13.2.0`
- الجهاز المفحوص: `darwin arm64`
- الملف native: Mach-O 64-bit bundle arm64

تم تحميل package الحقيقي مباشرة عبر Node وفتح SQLite في الذاكرة وتنفيذ:

```sql
SELECT 1
```

والنتيجة كانت `1`، مما يثبت أن prebuild الخاص بـ Apple Silicon قابل للتحميل في بيئة Node الحالية. يظل التحقق النهائي داخل Electron نفسه مطلوبًا على جهاز التطوير الفعلي للتأكد من ABI/runtime النهائي.

## نتائج التحقق

- تم بناء Electron Main قبل تعديل native loading بنجاح، لكن ذلك لم يعد معيارًا كافيًا للحل.
- فحص وجود native prebuild نجح.
- اختبار تحميل `better-sqlite3` من package الحقيقي في Node نجح.
- لم يكتمل تشغيل `pnpm dev` داخل هذه البيئة بعد التعديل.

أثناء محاولة إعادة تثبيت workspace بعد إضافة الاعتماد المباشر، فشل `pnpm install` لأن البيئة بلا وصول للشبكة وبها cache غير مكتمل، ثم أصبحت `node_modules` غير مكتملة. لذلك لم أَدّعِ نجاح:

- `pnpm lint` بعد آخر تعديل.
- `pnpm typecheck` بعد آخر تعديل.
- `pnpm test` بعد آخر تعديل.
- تشغيل Electron Main فعليًا وفتح SQLite داخله.

يلزم على الجهاز الفعلي المتصل بالشبكة تنفيذ:

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm dev
```

والتحقق من ظهور رسالة بدء Fastify وفتح قاعدة SQLite دون مسار `out/build/Release`.
