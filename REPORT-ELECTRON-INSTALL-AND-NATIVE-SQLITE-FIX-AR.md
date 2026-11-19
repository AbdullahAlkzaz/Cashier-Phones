# تقرير إصلاح تثبيت Electron وnative SQLite

## السبب الفعلي

`electron-vite` لا يعرض رسالة `Electron uninstall` بسبب إصدار غير صحيح. الرسالة تظهر في `getElectronPath()` عندما لا يجد `electron-vite` ملف `path.txt` داخل حزمة Electron:

```text
node_modules/.pnpm/electron@45.3.3/node_modules/electron/path.txt
```

الفحص أثبت أن حزمة Electron الصحيحة هي `45.3.3`، وأن ملف `path.txt` يشير إلى:

```text
Electron.app/Contents/MacOS/Electron
```

كما أن الملف التنفيذي موجود داخل:

```text
node_modules/.pnpm/electron@45.3.3/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron
```

المشكلة كانت أن تنزيل Electron التنفيذي لم يكن مضمونًا كجزء من دورة `pnpm install`، ولذلك كان يمكن أن تبدأ عملية التطوير قبل توفر `path.txt` أو الـ binary.

## الإصلاحات

تم تعديل:

- `apps/desktop/package.json`
- `apps/desktop/electron.vite.config.ts` — من الإصلاح السابق الخاص بـ native SQLite.

تمت إضافة:

```json
"postinstall": "node node_modules/electron/install.js"
```

إلى Desktop. هذا يستدعي installer الرسمي الموجود داخل نفس نسخة Electron، ولا يغير الإصدار ولا ينسخ ملفات إلى `out`.

كما بقي الإصلاح السابق لـ SQLite فعالًا:

```ts
include: ["better-sqlite3"]
```

لإبقاء `better-sqlite3` خارج Main bundle، مع الاعتماد المباشر الموجود في `apps/desktop/package.json`. ونتيجة ذلك كان Main bundle يحتوي:

```js
require("better-sqlite3")
```

بدل تضمين loader الذي يبحث في `out/build/Release`.

## نتائج الفحص

- نسخة Electron المطلوبة والمثبتة: `45.3.3`.
- `electron-vite` وجد `path.txt` والمسار التنفيذي.
- تم تجاوز مرحلة `Electron uninstall` أثناء `pnpm dev`.
- Main وPreload تم بناؤهما بنجاح.
- `pnpm lint` نجح.
- `pnpm typecheck` نجح.
- `pnpm test` نجح: 35 اختبارًا إجمالًا.
- prebuild `better-sqlite3` الخاص بـ `darwin-arm64` موجود، وتم تحميله سابقًا بنجاح عبر Node وتنفيذ `SELECT 1`.

## القيود المتبقية في بيئة الفحص

تشغيل:

```bash
pnpm --filter @cashier/desktop exec electron --version
```

وجد الحزمة التنفيذية لكنه انتهى بـ `SIGABRT` من بيئة التنفيذ. كما أن `pnpm dev` تجاوز `getElectronPath` ثم توقف عند:

```text
Error: listen EPERM: operation not permitted 127.0.0.1:5173
```

أي أن الفشل الحالي ليس `Electron uninstall` ولا مسار `better-sqlite3`، بل منع البيئة فتح listener لخادم Vite. كذلك فإن محاولة `pnpm install --offline` الأخيرة لم تكتمل بسبب عدم وجود بعض الحزم في cache المحلي، لذلك لا يمكن الادعاء بفتح نافذة Electron وSQLite داخل Main فعليًا في هذه البيئة.

## التحقق المطلوب على جهاز macOS الفعلي

مع اتصال الشبكة، شغّل:

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm --filter @cashier/desktop exec electron --version
pnpm dev
```

المتوقع أن تطبع نسخة Electron `v45.3.3`، ثم يبدأ Fastify المدمج، يفتح SQLite، وتظهر نافذة Cashier دون `Electron uninstall` أو مسار `out/build/Release`.

لم تبدأ أي Phase جديدة، ولم تتغير قاعدة البيانات أو منطق المبيعات والمشتريات.
