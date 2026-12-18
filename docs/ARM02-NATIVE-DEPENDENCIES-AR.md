# ARM02 — تأهيل التبعيات الأصلية ARM64

الأساس e3a63500c9574c8a9834fe692cede7ef35c626aa؛ المرحلة ARM01 #105 مدمجة بعد نجاح فحوص AMD64/ARM64 على Debian 12/13. لا تغيير للمثبت أو lockfile أو قاعدة البيانات أو مستودع Radius2.

- Node 24 كما في CI الحالي، pnpm بالإصدار المثبت في package.json، تثبيت frozen-lockfile داخل حاوية Debian مستقلة على ARM64 فعلي.
- Debian 12: اختبار تحميل Prisma وتوليد العميل والتحقق من schema، تشغيل Sharp فعلياً وNext SWC الأصلي. Debian 13: نفس الفحوص ثم بناء backend/frontend وإثبات وجود خوادم standalone.
- لا إعادة استخدام node_modules من AMD64، ولا السماح بفحوص صورية أو تجاوز lockfile. لا اتصال بقواعد بيانات إنتاجية.
- AMD64 يحتفظ بفحوصه الحالية. لا تعادل هذه المرحلة قبول التثبيت أو استعلام MariaDB فعلياً أو تشغيل RADIUS على Orange Pi؛ تبقى ARM03–ARM07.
- مرجع صور Node الرسمية: https://github.com/nodejs/docker-node و https://hub.docker.com/_/node (24-bookworm، 24-trixie). مرجع الكود الحالي: package.json، backend/prisma/schema.prisma، pnpm-workspace.yaml، check-web.yml.
- نتيجة هذه الدفعة غير مثبتة عند فتح PR؛ يلزم نجاح الفحوص كافة قبل الدمج.
