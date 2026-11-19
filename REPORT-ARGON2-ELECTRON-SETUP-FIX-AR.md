# تقرير إصلاح Argon2 في إعداد Cashier الأولي

## السبب

المكتبة المستخدمة هي `@node-rs/argon2@2.2.2`. ملفاتها التنفيذية CommonJS وتصدر الدوال عبر `module.exports.hash` و`module.exports.verify`.

كان `authService.ts` يستخدم named import:

```ts
import { hash, verify } from "@node-rs/argon2";
```

عند تجميع Main Process عبر Electron Vite، تم تحويل الاستيراد إلى كائن CommonJS لا يحتوي `hash` في المستوى المتوقع، فظهر:

```text
TypeError: (0, import_argon2.hash) is not a function
```

## الإصلاح

تم تعديل:

- `apps/server/src/services/authService.ts`

ليستخدم default interop المتوافق مع CommonJS/ESM:

```ts
import argon2 from "@node-rs/argon2";
```

وجميع الاستخدامات أصبحت:

```ts
argon2.hash(...)
argon2.verify(...)
```

يشمل ذلك الإعداد الأولي، تسجيل الدخول، واسترجاع كلمة السر. لم تتغير خوارزمية Argon2id أو إعدادات كلمات السر أو قاعدة البيانات.

## التحقق

- `pnpm lint` — ناجح.
- `pnpm typecheck` — ناجح.
- `pnpm test` — ناجح: 5 ملفات و31 اختبارًا.
- `pnpm --filter @cashier/desktop build` — ناجح.
- تم فحص Main bundle، وأصبح يحتوي فعليًا على `import_argon2.default.hash` و`import_argon2.default.verify`.
- اختبارات الخادم تمر عبر `setupOwner` وتتحقق من إنشاء hash Argon2id والتحقق منه.

تمت محاولة تشغيل `pnpm dev`، فنجح بناء Main وPreload، لكن البيئة الحالية منعت خادم Vite من فتح `127.0.0.1:5173` بخطأ `EPERM`. لذلك لم يمكن فتح نافذة Electron وتنفيذ حفظ الإعداد من GUI فعليًا داخل هذه البيئة المقيدة. اختبار الإعداد عبر الخادم المعزول ناجح، وسبب خطأ Argon2 في Main bundle عولج.

لم يتم حذف قاعدة البيانات أو إعادة تهيئتها، ولم يتغير منطق حماية جهاز الكاشير أو أجهزة LAN.
