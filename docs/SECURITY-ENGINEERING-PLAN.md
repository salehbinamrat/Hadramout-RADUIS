# خطة التحسين الهندسي والأمني المعتمدة — 2026-12-13
أقر المالك هذه الخطة إضافة إلى P0-CENTRAL-HOTSPOT.md وليس بديلاً عنها. المصدر: مراجعة main e225afe4؛ لا اعتماد إنتاجي أو تغيير مخطط أو أسماء المستودع والخدمات بلا تأهيل. مسارات مستقلة، حد مبدئي ثلاثة مختبرات ثقيلة جارية، لا دمج قبل نجاح جميع البوابات للرأس الحالي المتوافق مع main. لا تعطيل اختبارات موجودة؛ P0 يبقى مسودة حتى القبول الميداني v6/v7 والتحديث الآمن.
| المرحلة | نطاق العمل وبوابة القبول |
|---|---|
| SEC-01 P0 | Agent JWT fail closed، إبطال الجلسة والتحقق من claims، اختبار توقيع فعلي وحالات DB outage/disabled/revoked، ثم HTTP حقيقي على MariaDB معزولة. |
| SEC-02 P0 | CORS same-origin/allowlist وpreflight وCSRF؛ Nginx overwrite trusted IP، عدم الثقة في XFF الأول، منع الوصول المباشر غير الموثوق، Redis rate limit أو fallback محدود؛ اختبار proxy/NAT وisolation/login. |
| SEC-03 P0 | مصادقة خدمة WhatsApp الداخلية وجميع المستدعين، تدوير السر عبر ترقية آمنة، حماية الجلسة وQR والمهلة؛ اختبار اصطناعي دون إرسال حقيقي. |
| SEC-04 P1 | أخطاء عامة للـ 5xx وسجلات آمنة، ترويسات متسقة لكل origin، لا كسر camera/print/maps. |
| QA-01 P1 | جرد 28 ملف اختبار، runner مناسب (node:test/Vitest)، فصل وحدوي/HTTP/DB؛ لا نجاح وهمي من تخطي الاختبارات عند عدم جاهزية الخادم، IDOR/payment إلزامية. |
| QA-02 P1 | قياس typecheck/lint، إصلاح تراكمي ثم إزالة ignoreBuildErrors؛ لا تعطيل فحوص لإخفاء أخطاء. |
| CI-01 P1 | قياس زمن jobs، caching والتوازي؛ QEMU والترقية/الرجوع إلزامية لتغييرات حساسة وقبول الإصدار، لا نقل شامل إلى الليل بلا دليل تكافؤ. |
| DEP-01 P2 | تدقيق lockfile، Next/ESLint وPrisma والأنواع وBaileys، جرد XLSX/ExcelJS قبل الاستبدال؛ اختبار جميع الاستيراد/التصدير. |
| ARCH-01 P2 | فصل frontend/backend، مراجعة serverExternalPackages وBACKEND_URL المحلي، الحفاظ على Nginx الإنتاجي. |
| LOC-01 P1 | العربية RTL وأرقام لاتينية، +967 وAsia/Aden افتراضيان قابلان للتهيئة؛ حفظ التاريخ والأرصدة والفواتير القائمة، دعم دول أخرى. |
| DOC-01 P2 | README عربي وهوية حضرموت و5 تطبيقات وتوثيق workflow الصحيح؛ حفظ حقوق SALFANET، عدم تغيير اسم repo أو workspace/PM2 دون خطة توافق. تنظيم docs بموافقة قبل النقل/الأرشفة. |
## الدفعة الأولى SEC-01 / SEC-04a
مرجعيات OWASP Authorization (https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) وSession Management (https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) وError Handling (https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html): فشل التحقق لا يمنح الوصول، إبطال جلسات الوكيل، وإخفاء تفاصيل 5xx. تطبيق فعلي: verifyAgentToken يفوض إلى policy تختبر HS256 وexp وsessionVersion صريح صحيح غير سالب ثم lookup حي، وترفض أي خطأ. التوكن القديم بلا sessionVersion يحتاج إعادة تسجيل الدخول؛ لا تغيير مدة الجلسة أو المخطط أو مفتاح الإنتاج. handleRouteError يحافظ على HttpError المقصود 4xx ويخفي تفاصيل 5xx؛ لا يسجل بيانات الاعتماد أو الخطأ الخام، يسجل صنف الخطأ فقط، تشخيص آمن أكثر تفصيلاً لاحقًا. اختبار node:test حقيقي لتوقيعات JWT وlookup اصطناعي وحالات الخطأ، أضيف إلى أمر CI الحالي دون حذف فحوص. هذا ليس اختبار HTTP/DB outage حقيقي ولا اعتماد إنتاجي؛ مطلوب لاحقًا. لا ادعاء معالجة SEC-02/03 أو باقي الخطة.
