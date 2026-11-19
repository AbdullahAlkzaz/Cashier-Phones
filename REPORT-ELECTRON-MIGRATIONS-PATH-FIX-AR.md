# تقرير إصلاح مسار Migrations في Electron Embedded Server

## السبب

ملفات SQL موجودة فعليًا في:

```text
apps/server/src/db/migrations/0001_init.sql
```

وكان `migrate()` يحسب المسار اعتمادًا على موقع الملف المجمّع:

```ts
path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations")
```

عند تشغيل Electron Main بعد bundling أصبح `import.meta.url` داخل:

```text
apps/desktop/out/main/index.js
```

لذلك بحث السيرفر عن:

```text
apps/desktop/out/main/migrations
```

لكن مجلد SQL لم يكن يُنتج ضمن مخرجات Electron، فظهر `ENOENT`.

## الحل

تم تعديل:

- `apps/desktop/electron.vite.config.ts`

وأضيف Vite/Rollup plugin محلي بدون Dependency جديدة يقوم أثناء بناء Main بـ:

1. قراءة `apps/server/src/db/migrations` من المصدر.
2. التحقق من وجود المجلد ووجود ملفات `.sql`، والفشل الصريح إذا لم توجد.
3. قراءة محتوى كل ملف فعليًا.
4. إخراجه إلى `out/main/migrations/<same-file-name>`.
5. الحفاظ على الترتيب الاسمي نفسه؛ نظام `migrate()` الحالي لم يتغير.

هذا يعمل في Development لأن Electron Vite يعيد بناء Main إلى `out/main`، ويعمل في Production لأن الملفات تصبح assets ضمن مخرجات Main المستخدمة للتوزيع. لا يعتمد على مسار مستخدم أو جهاز بعينه، ولا ينشئ migrations جديدة أو يغير محتوى قاعدة البيانات.

## دليل التحقق من الملفات

بعد البناء ظهر:

```text
apps/desktop/out/main/migrations/0001_init.sql
```

وتمت مقارنة الملف الناتج مع:

```text
apps/server/src/db/migrations/0001_init.sql
```

وكان التطابق كاملًا.

## نتائج الاختبارات

- `pnpm lint` — ناجح.
- `pnpm typecheck` — ناجح.
- `pnpm test` — ناجح: 5 ملفات و35 اختبارًا.
- `pnpm --filter @cashier/desktop build` — ناجح، وظهر ملف migration ضمن output.
- `pnpm dev` — بنى Main وPreload وظهر asset migration بنجاح، ثم توقف بسبب قيد البيئة:

```text
Error: listen EPERM: operation not permitted 127.0.0.1:5173
```

هذا القيد يمنع خادم Vite من فتح منفذ في بيئة الفحص، لذلك لم يمكن فتح نافذة Electron فعليًا هنا. لم يظهر خطأ `ENOENT` الخاص بالمigrations بعد التعديل، ولم يتم الادعاء بأن SQLite فُتحت داخل Electron في هذه البيئة المقيدة.

اختبارات الخادم الحالية ما زالت تتحقق من تطبيق migration الحقيقي في SQLite المعزولة، ولم تُستخدم قاعدة بيانات المستخدم.

## الملفات المعدلة

- `apps/desktop/electron.vite.config.ts`
- `REPORT-ELECTRON-MIGRATIONS-PATH-FIX-AR.md`

لم تتغير قاعدة البيانات أو ملفات migrations أو ترتيب تنفيذها، ولم تبدأ أي Phase جديدة.
