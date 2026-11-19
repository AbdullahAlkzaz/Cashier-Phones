# تقرير اكتشاف وتدقيق مشروع Cashier

تاريخ التدقيق: 2026-11-18 — النطاق: قراءة ساكنة وفحوصات آمنة فقط.

## 1. الملخص التنفيذي

المشروع الحالي نواة أولية قابلة للبناء والاختبار، وليس نظام إدارة محل جاهزًا للتشغيل. التنفيذ الفعلي يقتصر على تهيئة SQLite وmigration واحدة، إعداد المالك والأمان، إعدادات بسيطة مع audit، واجهة Electron/React عربية RTL تعرض شاشة الإعداد وهيكل تنقل، ودوال المال والضريبة المشتركة.

لا توجد طبقة Repositories ولا خدمات أعمال للمبيعات أو المشتريات أو المخزون أو المرتجعات أو الإصلاحات أو المحاسبة أو الطباعة أو النسخ الاحتياطي. وجود الجداول لا يمثل تنفيذًا للوظيفة.

أهم النتائج:

1. Critical / Missing: لا توجد وظائف تشغيلية للبيع والشراء والمخزون والنقد، لذلك لا يمكن اعتبار MVP منفذًا.
2. High / Confirmed: Electron لا يشغّل خادم Fastify؛ وهذا مذكور أيضًا كغير منفذ في README.md:30-33.
3. High / Confirmed: لا توجد حماية تشغيلية لجداول المال والمخزون، لعدم وجود خدمات أو مسارات لها.
4. High / Confirmed: لا توجد طباعة أو نسخ احتياطي تلقائي أو تقارير أو إغلاق يومي.
5. Medium / Confirmed: إعدادات PUT تتحقق من اسم المفتاح وكون القيمة string فقط، لا من نطاق وقيم كل إعداد (packages/shared/src/schemas.ts:28-32).
6. Medium / Potential: القيمة الافتراضية CASHIER_HOST=0.0.0.0 أوسع من شرط AGENTS.md الذي يطلب الربط بعنوان LAN محدد.

## 2. المعمارية الفعلية

التدفق الموجود فعليًا:

React renderer → fetch → Fastify routes → services محدودة → better-sqlite3

- واجهة API في apps/desktop/src/renderer/src/lib/api.ts:12-29 تضيف x-access-key وx-owner-token.
- Fastify في apps/server/src/app.ts:23-104 يعرّف health، setup status، setup، owner unlock/lock/reset، settings GET/PUT فقط.
- التحقق عبر Zod في app.ts:5 وpackages/shared/src/schemas.ts.
- الخدمات محدودة إلى authService.ts وsettingsService.ts وauditService.ts.
- SQL موجود مباشرة في الخدمات وdb/index.ts؛ لا توجد Repositories.
- SQLite يفتح في apps/server/src/db/index.ts:8-15 مع WAL وforeign keys وbusy timeout وsynchronous NORMAL.

الالتزام المعماري جزئي: UI لا يلمس SQLite مباشرة، لكن لا توجد Service/Repository architecture للوظائف التجارية. Electron main في apps/desktop/src/main/index.ts:4-38 ينشئ نافذة فقط، بينما apps/server/src/index.ts:6-13 يبدأ الخادم كعملية مستقلة.

## 3. هيكل المشروع ونقاط التشغيل

- apps/server: Fastify، SQLite، migration واحدة، وخدمات auth/settings/audit واختبار API.
- apps/desktop: Electron main/preload، React renderer، Tailwind، شاشة الإعداد والتنقل.
- packages/shared: المال والضريبة وZod schemas والاختبارات.
- docs/schema.sql: مخطط قاعدة البيانات.
- README.md وAGENTS.md.

لا يوجد playwright.config.*، ولا إعداد Vitest مركزي، ولا ملفات تقارير أو طباعة أو نسخ احتياطي، ولا مجلد data ظاهر في الشجرة.

الجذر package.json:6-14 يعرّف dev وdev:server وdev:desktop وlint وtypecheck وtest. الاعتماديات الرئيسية: Fastify، better-sqlite3، Zod، Argon2، Helmet، CORS، Electron، React، Tailwind، Vitest.

Confirmed: dependency @fastify/rate-limit موجودة في apps/server/package.json:15-18 لكنها غير مسجلة أو مستخدمة في app.ts. لا يوجد script build في الجذر.

### الإرشادات والمهارات

تمت قراءة AGENTS.md كاملًا، وكذلك uai-project-discovery وuai-git-preservation وuai-documentation-audit وuai-safety-readonly وuai-graph-policy.

المهارات التي يسميها AGENTS.md (shop-frontend-rtl وshop-printing وshop-security وshop-testing) غير موجودة في المسارات المتوقعة. graphify/SKILL.md غير موجود أيضًا. هذه Unknown/Documentation gap.

يوجد مجلد حرفي غير اعتيادي باسم ./{docs,.agents/skills/{shop-frontend-rtl,shop-backend-api,shop-security,shop-testing,shop-printing}} لكنه فارغ عمليًا ولا يمثل مسارات المهارات المطلوبة.

## 4. حالة كل Module

| Module | الحالة | الدليل والنتيجة |
|---|---|---|
| Settings | Partial | app.ts:95-102 وsettingsService.ts:3-29 وschemas.ts:15-32. توجد GET/PUT وseed وaudit؛ لا رفع شعار ولا file policy ولا شاشة إعداد فعلية. |
| Authentication & Owner Password | Partial | authService.ts:1-64 وownerSession.ts:3-48 وapp.test.ts:26-118. Argon2id وrecovery وLAN key وsession وlock موجودة؛ لا حماية عمليات الأعمال لأنها غير موجودة. |
| Products & Inventory | Missing | schema فقط في schema.sql:79-94 و114-124؛ لا API/service/repository/UI/tests. |
| Phones & IMEI | Schema-only / Missing | schema.sql:97-112؛ IMEI unique فقط ولا إدخال/بحث/بيع/إرجاع. purchase_item_id ليس FK رغم التعليق في schema.sql:108 و344. |
| Purchases | Missing | schema.sql:191-219 فقط؛ لا invoice أو numbering أو cash/stock transaction أو tests. |
| Sales | Missing | schema.sql:221-251 فقط؛ لا cashier workflow أو barcode أو invoice أو receipt أو tests. |
| Sales Returns | Missing | schema.sql:254-281 فقط؛ لا cap أو cash out أو restock أو IMEI أو profit adjustment. |
| Purchase Returns | Missing | schema.sql:283-306 فقط؛ لا cap أو cash in أو stock decrement أو phone handling. |
| Stocktake | Schema-only / Missing | schema.sql:126-148؛ لا فتح/عد/إكمال/owner confirmation أو movements. |
| Repairs | Schema-only / Missing | schema.sql:308-342؛ لا intake/deposit/delivery/history/parts/cashbox/sticker. |
| Cashboxes & Transactions | Schema-only / Missing | schema.sql:150-179؛ الحسابان والـ transactions معرفان فقط، ولا writers أو balances أو transfer. |
| Expenses & Salaries | Schema-only / Missing | schema.sql:156-176؛ لا API أو owner gate أو UI. |
| Daily Closing | Schema-only / Missing | schema.sql:181-189؛ لا expected/actual cash أو closing workflow. |
| Reports | Missing | لا routes/services/repositories/UI/tests ولا daily/monthly in-out أو profit. |
| Thermal Printing | Missing | settings فقط في schema.sql:49-56 وschemas.ts:20-24؛ لا ESC/POS أو TSPL أو LAN/USB أو renderers. |
| Automatic Backup | Missing | لا خدمة backup/restore أو scheduler أو security أو tests. |

كل الصفحات التشغيلية Placeholder: apps/desktop/src/renderer/src/pages/HomePage.tsx:5-13.

## 5. حالة قاعدة البيانات

### Migration والتوافق

- يوجد ملف migration واحد: apps/server/src/db/migrations/0001_init.sql.
- docs/schema.sql وmigration متطابقان نصيًا وفق diff -u.
- migrate في apps/server/src/db/index.ts:18-33 ينشئ _migrations ويطبق كل ملف في transaction منفصل.
- لم تُنفذ migration على قاعدة بيانات ملف أو قاعدة مستخدم؛ اختبار migration طبقها فقط على :memory:.

### العلاقات والقيود

المخطط يحتوي على settings/owner_auth/audit/counters، master data، products/phones/stock movements، stocktake، accounts/transactions/daily closing، purchases/sales/returns، repairs، مع CHECK/UNIQUE/FK وفهارس أساسية.

Confirmed: phones.purchase_item_id ليس FK ولا توجد service layer تفرض العلاقة.

Potential: products.qty موصوف كـ cached بينما الحقيقة SUM(stock_movements) (schema.sql:85-88)، لكن لا يوجد كود يحافظ على الاتساق.

Potential: stock_count_items.difference يحسب counted_qty - system_qty عندما يكون counted_qty NULL، ولا يوجد service يمنع الإكمال عند عدم العد.

WAL والمعاملات ملتزمان جزئيًا: openDb يفعّل WAL وforeign keys وbusy timeout، وmigration/settings/auth تستخدم transactions؛ لكن لا توجد معاملات أعمال لأن الأعمال غير منفذة.

## 6. مراجعة الالتزام بـ AGENTS.md

| القاعدة | الحالة | الدليل |
|---|---|---|
| Money integer piasters | ملتزم جزئيًا | schema يستخدم INTEGER وmoney.ts:1-26؛ لا وظائف أعمال |
| عدم استخدام Float | ملتزم جزئيًا | لا parseFloat؛ الحسابات تستخدم Number/Math ولا safe-integer guard |
| كل cash movement في transactions | غير قابل للتحقق / غير منفذ | جدول فقط، لا writers |
| كل stock change في stock_movements | غير قابل للتحقق / غير منفذ | جدول فقط، لا writers |
| IMEI unique وعدم البيع مرتين | ملتزم جزئيًا | schema يفرض unique/status؛ لا sales service |
| أرقام server-side داخل transaction | غير منفذ | counters seeded فقط |
| الضرائب shared ومطفأة افتراضيًا | ملتزم جزئيًا | tax.ts:21-34 وschema.sql:33-34؛ لا invoice persistence |
| الفواتير immutable مع reversal/audit | غير منفذ | لا invoice routes/services |
| returns منفصلة وبقيودها | Schema موجود، التنفيذ مفقود | schema.sql:254-306 |
| repair ticket جديد لكل زيارة | Schema يدعمه، API/UI مفقود | schema.sql:309-326 |
| stocktake transaction وowner confirmation | غير منفذ | schema فقط |
| settings والهوية من DB | جزئي | seed وsettings API؛ لا print code/upload |
| UI عربي RTL | جزئي | index.html:1 وShell وar.ts؛ المحتوى التشغيلي غير موجود |
| loading/empty/error لكل form | جزئي | App/Setup فقط؛ الصفحات الفعلية غير موجودة |
| keyboard-first | غير منفذ | لا barcode/Enter/F-key handlers |
| printing server-side | غير منفذ | لا print service |
| LAN binding/access key | جزئي | access key في app.ts:37-43؛ default host واسع |
| validation Zod | جزئي | setup/auth/settings فقط |
| parameterized SQL | ملتزم في SQL الموجود | placeholders في الخدمات |
| audit لكل حساس | جزئي | setup/unlock failure/reset/settings فقط |
| automatic daily backup | غير منفذ | لا ملفات أو code |
| الاختبارات | جزئي | 5 shared + 9 server؛ لا modules/E2E/desktop |

## 7. مراجعة الأمان

نقاط مؤكدة: Argon2id لكلمة السر والاسترجاع (authService.ts:1,36,49,56-60)، عدم حفظ كلمة السر صراحة، تدوير recovery code، LAN key عشوائي SHA-256 مع timing-safe comparison، owner session في الذاكرة مع idle expiry، access key للأجهزة غير loopback، Zod/error shape عربي، وparameterized SQL.

النواقص:

- High / Confirmed: @fastify/rate-limit dependency غير مستخدمة؛ الحماية الحالية لفشل owner unlock/reset فقط وليست rate limit عامة.
- Medium / Confirmed: settings validation سطحية.
- Medium / Potential: CORS origin: true في app.ts:25-26 يعكس origins عشوائية.
- High / Potential: CASHIER_HOST الافتراضي 0.0.0.0 خلاف عبارة bind to LAN IP only.
- Missing: لا حماية أو audit أو restore security للنسخ الاحتياطي.
- Unknown: لا يمكن تقييم تشفير lock_code أو حماية الصور أو صلاحيات data directory أو secure deletion؛ لا يوجد تنفيذ.

## 8. مراجعة الواجهة وUX

الموجود: index.html:1 يحدد lang=ar وdir=rtl؛ Cairo وlayout أساسي؛ Shell sidebar يمينًا؛ SetupPage لديه loading/error وعرض الأسرار مرة واحدة؛ App لديه loading/down/setup/ready؛ ar.ts يجمع strings العربية.

النواقص المؤكدة: لا شاشات invoice/products/purchases/sales/repairs/accounts/reports/settings؛ لا keyboard workflow أو barcode/IMEI handling؛ لا empty states فعلية أو validation forms فعلية؛ suppliers موجود في navigation دون API/UI؛ لا responsive تحقق فعلي؛ لا UI/E2E أو RTL visual tests.

## 9. مراجعة الطباعة

لا يوجد تنفيذ للطابعتين.

- Xprinter XP-Q807K: settings فقط لـ connection/host/port/USB name/paper dots (schema.sql:49-52). لا ESC/POS ولا 576-dot formatting ولا receipt renderer.
- Xprinter XP-233B: settings فقط لـ label connection/size/gap/density/speed (schema.sql:53-56). لا TSPL ولا 240x320 dots ولا sticker renderer.
- TCP 9100 وUSB RAW غير مستخدمين في source.
- لا integration مع shop identity أو QR أو logo أو footer أو warranty.
- لا retry/timeout/error reporting أو printer payload tests.

التصنيف Missing، وتفاصيل صحة قيم الأجهزة Unknown حتى يوجد implementation واختبار على الأجهزة.

## 10. حالة الاختبارات

### تم تشغيله

- pnpm lint: نجح.
- pnpm typecheck: نجح.
- pnpm test: نجح.
- shared: ملف واحد، 5 tests passed.
- server: ملف واحد، 9 tests passed.
- desktop: script يطبع no desktop tests yet ولا ينفذ اختبارًا.

اختبارات server تنشئ SQLite عبر openDb(":memory:") وتستعمل migration في الذاكرة فقط (apps/server/tests/app.test.ts:8-11). لم تُستخدم قاعدة بيانات ملف أو بيانات مستخدم.

### لم يُشغّل

لم تُشغّل خدمة server أو Electron على بيانات فعلية، ولم تُنفذ migration على قاعدة ملف، ولم يُشغّل Playwright لغياب dependency/config/tests، ولم تُجرَ coverage، ولم تُختبر الطباعة أو LAN بين جهازين أو backup/restore أو UI حقيقي.

فجوات الاختبار: لا tests للمبيعات/المشتريات/المرتجعات/stock movements/transactions أو immutability/reversal/no-double-sale أو concurrent numbering/idempotency أو typed settings.

## 11. المشكلات مرتبة حسب الأولوية

### Critical

1. Missing — المنتج غير قابل للتشغيل التجاري.
   - الدليل: مسارات الإعداد والأمان والإعدادات فقط في app.ts:49-101، وكل HomePage غير dashboard Placeholder.
   - التأثير: لا بيع أو شراء أو مخزون أو إصلاح أو نقد أو تقارير أو طباعة أو backup.
   - التوصية: تثبيت baseline معماري واختباراته ثم تنفيذ module واحدة في كل مرة ضمن MVP.

2. Missing — لا enforcement فعلي لقواعد المال والمخزون.
   - الدليل: الجداول في schema.sql:114-179، لكن لا writers أو services.
   - التأثير: لا يمكن ضمان اتساق stock/cash أو audit/reversal.
   - التوصية: بناء service/repository transactions مع اختبارات atomically قبل UI الكامل.

### High

3. Confirmed — Electron لا يبدأ server.
   - الدليل: desktop/src/main/index.ts:4-38 مقابل server/src/index.ts:6-13.
   - التأثير: التشغيل كتطبيق Cashier واحد لا يتحقق.
   - التوصية: تصميم lifecycle واضح للخادم داخل main أو قرار تشغيل منفصل موثق.

4. Missing — الطباعة والنسخ الاحتياطي غير منفذين.
   - الدليل: لا ملفات print/backup؛ settings فقط.
   - التأثير: لا receipts/stickers ولا تعافٍ من فقد البيانات.
   - التوصية: payload tests وbackup restore verification قبل اعتبار MVP جاهزًا.

5. Potential — الربط الافتراضي واسع.
   - الدليل: config.ts:7-9 يضع 0.0.0.0.
   - التأثير: تعريض المنفذ على كل الواجهات.
   - التوصية: حسم bind policy وإضافة اختبار إعداد.

### Medium

6. Confirmed — settings validation سطحية.
   - الدليل: schemas.ts:28-32 يتحقق من keys وmax string فقط.
   - التأثير: قيم غير صالحة للطباعة/الضريبة قد تمر.
   - التوصية: schema typed لكل key مع range/enum/URL/path policy واختبارات.

7. Confirmed — المهارات المرجعية غير موجودة.
   - الدليل: المسارات في AGENTS.md لا تحتوي SKILL.md قابلًا للقراءة.
   - التأثير: تعذر التحقق من معايير frontend/security/printing/testing.
   - التوصية: استعادة المهارات أو تحديث AGENTS.md قبل التطوير.

8. Confirmed — لا توجد Git metadata فعالة.
   - الدليل: git rev-parse --show-toplevel فشل من جذر Cashier.
   - التأثير: لا يمكن ضمان tracked/untracked history أو مقارنة تغييرات مستقبلية.
   - التوصية: حسم هل المجلد snapshot أم repo دون تغيير الحالة.

### Low

9. Confirmed — desktop test script ليس اختبارًا.
   - الدليل: apps/desktop/package.json:11 يطبع رسالة فقط.
   - التأثير: regressions في renderer/main قد تمر.
   - التوصية: إضافة اختبارات بعد استقرار أول module.

10. Potential — عدم وجود safe-integer guards للمال.
    - الدليل: money.ts:11 يحول إلى Number، وtax.ts:29-34 يحسب دون Number.isSafeInteger.
    - التأثير: مبالغ كبيرة قد تفقد الدقة.
    - التوصية: تحديد حدود المبالغ والتحقق منها في shared functions.

## 12. التوصيات للخطوات القادمة

1. تثبيت حالة المستودع والمهارات: تأكيد canonical Git root واستعادة المهارات.
2. اعتماد server lifecycle: server من Electron main أم خدمة منفصلة؟ ثم اختبار تشغيل آمن.
3. إكمال repositories/services/API schemas/error mapping/audit helpers/transaction helpers.
4. تنفيذ أول module فقط، مع money/stock rules واختبارات service/integration قبل الواجهة.
5. إضافة typed settings وتثبيت سياسة LAN/CORS/rate limiting.
6. بعد العمليات الأساسية: طباعة ESC/POS وTSPL باختبارات payload، ثم backup/restore معزول.
7. إنشاء Playwright/E2E واختبارات UI RTL بعد توفر الشاشات.

لا أوصي ببدء ميزات Later أو ميزات جديدة قبل معالجة فجوات الأساس.

## 13. الملفات التي فُحصت

AGENTS.md، README.md، package.json، pnpm-workspace.yaml، pnpm-lock.yaml، tsconfig.base.json؛ docs/schema.sql وapps/server/src/db/migrations/0001_init.sql كاملين؛ كل source في apps/server/src وapps/server/tests؛ كل source/config في apps/desktop/src وإعدادات Electron/Tailwind/TypeScript؛ كل packages/shared/src وpackages/shared/tests؛ وبنية المجلدات وmetadata ووجود/غياب Playwright وskills.

## 14. حدود التدقيق والتغييرات

- لم أعدّل أو أنشئ أو أحذف أي ملف source أو config أو بيانات مشروع آخر. أنشأ Vitest cache تلقائيًا داخل packages/shared/node_modules/.vite/vitest أثناء الاختبارات؛ لم ألمسه أو أحذفه.
- الملف المطلوب PROJECT-DISCOVERY-REPORT-AR.md هو artifact التقرير الوحيد الذي تم إنشاؤه.
- لم أغيّر قاعدة بيانات مستخدم، ولم أفتح قاعدة بيانات ملف، ولم أنفذ migration على قاعدة دائمة.
- لم أغيّر Git state، ولم أعمل commit/stage/reset/checkout.
- اختبارات server استخدمت قاعدة :memory: مؤقتة ضمن Vitest فقط؛ نجحت ولم تترك بيانات تشغيلية.

