# ARM01 — تأهيل معماريتي AMD64 وARM64
الهدف: Hadramout-RADUIS فقط. استكمال العمل الأولي في #102 الذي أغلق سابقاً بسبب قرار الفصل، دون فتح مشروع Pro أو تغيير Radius2. نقطة الأساس ae4ba524cc144e746ec2589846144493df12d9d5.

- نفس الشفرة والوظائف وMariaDB/FreeRADIUS الحالية، لا تغيير للمثبت الفعلي ولا الترحيلات.
- فحص قراءة فقط يطابق uname -m مع dpkg --print-architecture: x86_64/amd64 أو aarch64/arm64، Debian 12/13؛ Armbian المبني على Debian مؤهل مبدئياً فقط.
- شروط المختبر الأولية 4 GiB RAM (تنبيه) و20 GiB مساحة حرة (رفض عند النقص)، وليست سعة إنتاج مثبتة.
- فحوص CI أصلية على ubuntu-24.04 وubuntu-24.04-arm داخل Debian 12/13، مع حالة mismatch واختبار مسار غير موجود. المساحة المنخفضة في المضيف تُعامل كرفض متوقع لا كقبول المضيف.
- لا تعتبر هذه الفحوص تأهيلاً لـ Orange Pi أو مثبت كامل أو أي اختبار RouterOS ميداني؛ يلزم اختبار Armbian الفعلي وNVMe ومكونات Node/Prisma/FreeRADIUS/PM2 قبل الإصدار.
- المرجع: #102 و [Debian ports](https://www.debian.org/ports/) و [Armbian Orange Pi 5 Plus](https://www.armbian.com/orangepi-5-plus/). نتائج CI لم تثبت عند إنشاء هذه الدفعة.
