import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const brandingChecks = [
  [
    "frontend/src/app/layout.tsx",
    "company?.name || 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/admin/layout.tsx",
    "company?.name || 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/agent/layout.tsx",
    "company?.name || 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/customer/layout.tsx",
    "company?.name || 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/collector/layout.tsx",
    "company?.name || 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/technician/layout.tsx",
    "company?.name || 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/admin/login/page.tsx",
    "useState('حضرموت رايدوس')"
  ],
  [
    "frontend/src/app/customer/login/page.tsx",
    "useState('حضرموت رايدوس')"
  ],
  [
    "frontend/src/app/collector/login/page.tsx",
    "useState('حضرموت رايدوس')"
  ],
  [
    "frontend/src/app/technician/login/page.tsx",
    "useState('حضرموت رايدوس')"
  ],
  [
    "frontend/src/lib/manifest.ts",
    "const FALLBACK_NAME = 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/manifest.json/route.ts",
    "short_name: 'حضرموت رايدوس'"
  ],
  [
    "backend/prisma/seeds/seed-company.ts",
    "poweredBy: 'حضرموت رايدوس'"
  ],
  [
    "backend/prisma/seeds/seed-company.ts",
    "name: 'حضرموت رايدوس - Local Dev'"
  ],
  [
    "package.json",
    "Hadramout RADIUS — ISP/RADIUS"
  ]
];

for (const [path, expected] of brandingChecks) {
  test(`Branding: ${path} — ${expected}`, () => {
    assert.ok(read(path).includes(expected), 'Expected display branding missing');
  });
}

test('Keep workspace identifiers and upstream copyright', () => {
  assert.equal(JSON.parse(read('package.json')).name, 'salfanet-radius');
  assert.equal(JSON.parse(read('frontend/package.json')).name, '@salfanet/frontend');
  assert.ok(read('LICENSE').includes('Copyright (c) 2026 s4lfanet'));
});

// Branding must not remove customer-specific names or alter PWA navigation.
for (const [path, expected] of [
  [
    "frontend/src/lib/manifest.ts",
    "const companyName = company?.name || FALLBACK_NAME;"
  ],
  [
    "frontend/src/lib/manifest.ts",
    "start_url: config.start_url"
  ],
  [
    "frontend/src/lib/manifest.ts",
    "scope: config.scope"
  ],
  [
    "frontend/src/app/manifest.json/route.ts",
    "start_url: '/customer'"
  ],
  [
    "frontend/src/app/manifest.json/route.ts",
    "scope: '/'"
  ],
  [
    "frontend/src/app/layout.tsx",
    "manifest: \"/manifest.json\""
  ]
]) {
  test(`Preserve existing behavior: ${path} — ${expected}`, () => {
    assert.ok(read(path).includes(expected));
  });
}


test('Collector reuses the root variable font without a second Google font import', () => {
  const root = read('frontend/src/app/layout.tsx');
  const collector = read('frontend/src/app/collector/(portal)/layout.tsx');
  assert.match(root, /Plus_Jakarta_Sans\(\{[\s\S]*?weight: "variable"/);
  assert.ok(!collector.includes('next/font/google'));
  assert.ok(collector.includes('className="font-sans"'));
  assert.ok(collector.includes('<CollectorPortalLayout>{children}</CollectorPortalLayout>'));
  assert.ok(read('frontend/src/app/globals.css').includes('--font-sans: var(--font-jakarta)'));
});

 
// P01b1: test the real updater's early refusal without networking or production files.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const updater = fileURLToPath(new URL('../vps-install/updater.sh', import.meta.url));
const isolatedEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };

test('Updater uses independent release source and main; shell syntax is valid', () => {
  const src = read('frontend/vps-install/updater.sh');
  assert.match(src, /GITHUB_REPO="salehbinamrat\/Hadramout-RADUIS"/);
  assert.match(src, /USE_BRANCH="main"/);
  assert.ok(!src.includes('GITHUB_REPO="s4lfanet/salfanet-radius"'));
  execFileSync('bash', ['-n', updater]);
});

for (const [name, urls] of [
  ['upstream', ['https://github.com/s4lfanet/salfanet-radius.git']],
  ['lookalike', ['https://github.com/salehbinamrat/Hadramout-RADUIS-other.git']],
  ['multiple origins', ['https://github.com/salehbinamrat/Hadramout-RADUIS.git', 'https://github.com/s4lfanet/salfanet-radius.git']],
  ['missing origin', []]
]) {
  test('Updater refuses ' + name + ' before any privileged work', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hadramout-updater-'));
    try {
      const git = (...args) => execFileSync('git', ['-C', dir, ...args], { env: isolatedEnv, stdio: 'pipe' });
      git('init', '-q');
      if (urls.length) git('remote', 'add', 'origin', urls[0]);
      for (const url of urls.slice(1)) git('remote', 'set-url', '--add', 'origin', url);
      const result = spawnSync('bash', [updater, '--app-dir', dir], { env: isolatedEnv, encoding: 'utf8', timeout: 5000 });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Hadramout update refused: Git origin/);
      assert.doesNotMatch(result.stdout, /Creating backup|Updating via git branch|Fetching release information/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}


test('Arabic dictionary covers every original key and preserves placeholders', () => {
  const id = JSON.parse(read('frontend/src/locales/id.json'));
  const ar = JSON.parse(read('frontend/src/locales/ar.json'));
  const placeholders = (s) => [...s.matchAll(/\{\{[^{}]+\}\}|\{[^{}]+\}/g)].map(m => m[0]).sort();
  function checkSection(source, translated, prefix) {
    assert.deepEqual(Object.keys(translated).sort(), Object.keys(source).sort(), prefix);
    for (const key of Object.keys(source)) {
      const path = prefix + '.' + key;
      if (typeof source[key] === 'string') {
        assert.equal(typeof translated[key], 'string', path);
        assert.ok(translated[key].trim(), path);
        assert.deepEqual(placeholders(translated[key]), placeholders(source[key]), path);
      } else {
        checkSection(source[key], translated[key], path);
      }
    }
  }
  checkSection(id, ar, 'locale');
  assert.match(read('frontend/src/hooks/useTranslation.ts'), /getNestedValue\(arTranslations, key\)/);
});


test('Web sign-in screens display Arabic authentication copy', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/app/admin/login/page.tsx",
    "expected": [
      "حل متكامل لإدارة فوترة مزودي الإنترنت. أدر آلاف مشتركي MikroTik تلقائيًا وبأمان وكفاءة من لوحة واحدة.",
      "حل متكامل لإدارة فوترة مزودي الإنترنت وإدارة مشتركي MikroTik تلقائيًا.",
      "فوترة آلية — عزل تلقائي وإشعارات واتساب"
    ]
  },
  {
    "path": "frontend/src/app/collector/login/page.tsx",
    "expected": [
      "بوابة المحصلين لتحصيل مستحقات المشتركين في مناطق العمل وتسجيل المدفوعات النقدية والتحويلات وتلخيص الإيداعات اليومية.",
      "تحصيل مستحقات المشتركين ميدانيًا وتسجيل المدفوعات وتلخيص الإيداعات اليومية.",
      "تسجيل السداد ومواعيد الدفع وإرسال إثبات السداد عبر واتساب"
    ]
  },
  {
    "path": "frontend/src/app/customer/login/page.tsx",
    "expected": [
      "راجع فواتيرك وادفع إلكترونيًا وتابع حالة اشتراك الإنترنت في أي وقت.",
      "تعذر إرسال رمز التحقق. قد تكون خدمة واتساب غير متاحة حاليًا.",
      "الفواتير الرقمية — تنزيل الفواتير الشهرية وطباعتها بسهولة"
    ]
  },
  {
    "path": "frontend/src/app/technician/login/page.tsx",
    "expected": [
      "بوابة الفنيين الميدانيين لاستلام تذاكر العمل وتوثيق التركيب وتسجيل المشتركين من الموقع.",
      "بوابة الفنيين الميدانيين لاستلام التذاكر والتوثيق والتسجيل من الموقع.",
      "صور التوثيق — رفع صور التركيب والهوية من كاميرا الهاتف"
    ]
  },
  {
    "path": "frontend/src/app/admin/auth/two-factor/page.tsx",
    "expected": [
      "افتح تطبيق المصادقة (Google Authenticator أو Authy أو غيرهما) وأدخل رمز الحساب المكون من 6 أرقام.",
      "أدخل الرمز المكون من 6 أرقام من تطبيق المصادقة.",
      "رمز المصادقة غير صحيح. حاول مجددًا."
    ]
  },
  {
    "path": "frontend/src/app/agent/page.tsx",
    "expected": [
      "بوابة الموزعين الرسمية لإدارة مبيعات الكروت ومتابعة العمولات وتسجيل المشتركين الجدد في منطقتك.",
      "أدر مبيعات الكروت وتابع العمولات وسجل المشتركين في منطقتك.",
      "متابعة المشتركين — متابعة المسجلين عبر حسابك"
    ]
  }
]) {
    const source = read(path);
    for (const message of expected) assert.ok(source.includes(message), path + ': ' + message);
  }
});


test('Shared portal navigation and search expose Arabic display labels', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/app/admin/AdminClientLayout.tsx",
    "expected": [
      "company.name || 'حضرموت رايدوس'",
      "company.name?.charAt(0) || 'ح'",
      "aria-label=\"إغلاق البحث\""
    ]
  },
  {
    "path": "frontend/src/app/collector/CollectorPortalLayout.tsx",
    "expected": [
      "aria-label=\"قائمة بوابة المحصلين\"",
      "title: 'المشتركون المعزولون'",
      "title: 'إثباتات التحويل'"
    ]
  },
  {
    "path": "frontend/src/app/customer/CustomerClientLayout.tsx",
    "expected": [
      "aria-label=\"إغلاق الإشعارات\"",
      "aria-label=\"حذف الإشعار\"",
      "aria-label=\"التنقل السريع\""
    ]
  },
  {
    "path": "frontend/src/app/technician/TechnicianPortalLayout.tsx",
    "expected": [
      "aria-label=\"التنقل الرئيسي\"",
      "aria-label=\"الإشعارات\"",
      "aria-label=\"إغلاق القائمة\""
    ]
  },
  {
    "path": "frontend/src/components/ao/GlobalSearch.tsx",
    "expected": [
      "بحث عن مشترك أو فاتورة أو تذكرة أو قائمة…",
      "بحث عن مشترك أو فاتورة أو تذكرة أو قائمة",
      "اكتب حرفين على الأقل…"
    ]
  },
  {
    "path": "frontend/src/components/admin/LoginLinks.tsx",
    "expected": [
      "label: 'الإدارة وموظفو المكتب'",
      "نسخ رابط تسجيل دخول ${label}",
      "فتح صفحة تسجيل دخول ${label}"
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
});


test('Arabic notification controls, push explanations and install copy', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/components/NotificationDropdown.tsx",
    "expected": [
      "\n                الإشعارات\n",
      "عرض جميع الإشعارات",
      "{unreadCount} غير مقروءة"
    ]
  },
  {
    "path": "frontend/src/components/agent/NotificationDropdown.tsx",
    "expected": [
      "ستظهر الإشعارات هنا",
      "لا توجد إشعارات بعد",
      "تحديد الكل كمقروء"
    ]
  },
  {
    "path": "frontend/src/components/collector/CollectorNotificationBell.tsx",
    "expected": [
      "تظهر هنا تأكيدات الإيداعات ونتائج مراجعة إثباتات التحويل والتذاكر المخصصة لك.",
      "`الإشعارات، ${unread} غير مقروءة`",
      "aria-label=\"إغلاق الإشعارات\""
    ]
  },
  {
    "path": "frontend/src/components/push/SidebarPushToggle.tsx",
    "expected": [
      "على iPhone أو iPad، أضف البوابة إلى الشاشة الرئيسية أولاً (مشاركة، ثم إضافة إلى الشاشة الرئيسية)، ثم افتحها من أيقونتها.",
      "تعمل الإشعارات الفورية عبر HTTPS فقط. افتح البوابة باستخدام عنوان HTTPS.",
      "لا يدعم هذا المتصفح الإشعارات الفورية. جرّب أحدث إصدار من Chrome أو Edge."
    ]
  },
  {
    "path": "frontend/src/components/collector/CollectorPush.tsx",
    "expected": [
      "على iPhone أو iPad، أضف البوابة إلى الشاشة الرئيسية أولاً (مشاركة، ثم إضافة إلى الشاشة الرئيسية)، ثم افتحها من أيقونتها.",
      "تصلك تأكيدات الإيداعات ورفض إثباتات التحويل والتذاكر الجديدة فورًا حتى عندما تكون البوابة مغلقة.",
      "تعمل الإشعارات الفورية عبر HTTPS فقط. افتح البوابة باستخدام عنوان HTTPS."
    ]
  },
  {
    "path": "frontend/src/components/pwa-install-prompt.tsx",
    "expected": [
      "إضافة التطبيق إلى الشاشة الرئيسية لهاتفك",
      "aria-label=\"إغلاق\"",
      "\n        تثبيت\n"
    ]
  },
  {
    "path": "frontend/src/hooks/usePushNotification.ts",
    "expected": [
      "`لم يتم العثور على ${config.sessionLabel}. يرجى تسجيل الدخول مجددًا.`",
      "تعذر تهيئة خدمة الإشعارات الفورية.",
      "لا يدعم هذا المتصفح الإشعارات الفورية."
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
});


test('Arabic shared dialogs, pagination and error states retain display copy', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/components/admin/UpdateAvailableDialog.tsx",
    "expected": [
      "سيجلب التحديث أحدث الكود ويعيد البناء ثم يعيد تشغيل جميع الخدمات. سيتعذر الوصول إلى الويب مؤقتًا أثناء إعادة التشغيل.",
      "يستغرق التحديث عادةً 5–15 دقيقة. يمكنك إغلاق النافذة وسيستمر التحديث، ويمكن متابعة حالته في صفحة النظام.",
      "قد تكون بعض التغييرات قد طُبقت قبل الفشل، بما فيها تغييرات قاعدة البيانات. تحقق من حالة النظام والسجل الكامل في صفحة النظام."
    ]
  },
  {
    "path": "frontend/src/components/cyberpunk/SimpleModal.tsx",
    "expected": [
      "aria-label=\"إغلاق\""
    ]
  },
  {
    "path": "frontend/src/components/ui/dialog.tsx",
    "expected": [
      ">إغلاق</span>"
    ]
  },
  {
    "path": "frontend/src/components/cyberpunk/CyberToast.tsx",
    "expected": [
      "confirmText = 'تأكيد'",
      "cancelText = 'إلغاء'",
      "aria-label=\"إغلاق\""
    ]
  },
  {
    "path": "frontend/src/lib/sweetalert.ts",
    "expected": [
      "title = 'تأكيد'",
      "cancelText = 'إلغاء'",
      "confirmText = 'نعم'"
    ]
  },
  {
    "path": "frontend/src/components/Pagination.tsx",
    "expected": [
      "title=\"الأولى\"",
      "title=\"السابقة\"",
      "title=\"التالية\""
    ]
  },
  {
    "path": "frontend/src/components/kepegawaian/LoadError.tsx",
    "expected": [
      "'تعذر تحميل البيانات.'",
      ">إعادة المحاولة</button>"
    ]
  },
  {
    "path": "frontend/src/components/kepegawaian/ui.tsx",
    "expected": [
      "aria-label=\"جارٍ التحميل\"",
      "aria-label=\"إغلاق\""
    ]
  },
  {
    "path": "frontend/src/components/collector/ui.tsx",
    "expected": [
      "label = 'جارٍ تحميل البيانات...'",
      "تعذر تحميل البيانات</p>",
      "label: 'متوقف'"
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
  const updater = read('frontend/src/components/admin/UpdateAvailableDialog.tsx');
  assert.ok(updater.includes('قد تكون بعض التغييرات قد طُبقت قبل الفشل، بما فيها تغييرات قاعدة البيانات.'));
  assert.ok(updater.includes("const STEPS = ['Git pull', 'Prisma db push', 'Backend build', 'Frontend build', 'PM2 restart'] as const;"));
  assert.ok(!updater.includes('Data tidak berubah bila gagal sebelum langkah restart.'));
});


test('Arabic recovery pages and first-time setup guide retain translated copy', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/app/admin/error.tsx",
    "expected": [
      "حدث خطأ غير متوقع في صفحة الإدارة.",
      "معرف الخطأ: {error.digest}",
      "حدث خطأ"
    ]
  },
  {
    "path": "frontend/src/app/agent/error.tsx",
    "expected": [
      "حدث خطأ غير متوقع في صفحة الموزع.",
      "معرف الخطأ: {error.digest}",
      "حدث خطأ"
    ]
  },
  {
    "path": "frontend/src/app/customer/error.tsx",
    "expected": [
      "حدث خطأ في بوابة المشتركين.",
      "معرف الخطأ: {error.digest}",
      "حدث خطأ"
    ]
  },
  {
    "path": "frontend/src/app/technician/error.tsx",
    "expected": [
      "حدث خطأ في بوابة الفنيين.",
      "معرف الخطأ: {error.digest}",
      "حدث خطأ"
    ]
  },
  {
    "path": "frontend/src/app/error.tsx",
    "expected": [
      "حدث خطأ غير متوقع في التطبيق.",
      "معرف الخطأ: {error.digest}",
      "\n          الرئيسية\n"
    ]
  },
  {
    "path": "frontend/src/app/global-error.tsx",
    "expected": [
      "حدث خطأ غير متوقع في الصفحة.",
      "حدث خطأ",
      "إعادة المحاولة"
    ]
  },
  {
    "path": "frontend/src/app/not-found.tsx",
    "expected": [
      "الصفحة التي تبحث عنها غير موجودة أو نُقلت إلى مكان آخر.",
      "الصفحة غير موجودة",
      "العودة إلى الرئيسية"
    ]
  },
  {
    "path": "frontend/src/app/admin/loading.tsx",
    "expected": [
      "جارٍ التحميل..."
    ]
  },
  {
    "path": "frontend/src/app/agent/loading.tsx",
    "expected": [
      "جارٍ التحميل..."
    ]
  },
  {
    "path": "frontend/src/app/customer/loading.tsx",
    "expected": [
      "جارٍ التحميل..."
    ]
  },
  {
    "path": "frontend/src/app/loading.tsx",
    "expected": [
      "جارٍ التحميل..."
    ]
  },
  {
    "path": "frontend/src/app/technician/loading.tsx",
    "expected": [
      "جارٍ التحميل..."
    ]
  },
  {
    "path": "frontend/src/components/admin/PageGuide.tsx",
    "expected": [
      "لا يوجد دليل خاص بهذه الصفحة حتى الآن. تجد ترتيب خطوات الإعداد وأدلة الصفحات الأخرى في مركز الأدلة.",
      "aria-label=\"دليل هذه الصفحة\"",
      "خطوات الإعداد وجميع الأدلة"
    ]
  },
  {
    "path": "frontend/src/app/admin/panduan/page.tsx",
    "expected": [
      "خطوات إعداد حضرموت راديوس من البداية، وحلول المشكلات الشائعة، ومعاني المصطلحات، وطريقة استخدام كل صفحة. يمكنك فتح دليل الصفحة الحالية من زر الدليل في الشريط العلوي أيضًا.",
      "نفّذ الخطوات بالترتيب. تعتمد كل خطوة على سابقتها؛ فمثلًا لا يستطيع المشترك تسجيل الدخول إلا بعد توصيل الراوتر وFreeRADIUS.",
      "تحقق بالترتيب من الأعلى. اضغط على المشكلة لعرض خطوات معالجتها."
    ]
  },
  {
    "path": "frontend/src/lib/guides/admin-guides.ts",
    "expected": [
      "تسجيل الدخول الأول وتغيير كلمة المرور",
      "التحقق من الجدولة التلقائية",
      "يجب أن تكون الخدمة قيد التشغيل. بعد إضافة مشترك، اختبر تسجيل الدخول باسم مستخدم واحد في RadTest. إذا رُفض الراوتر، راجع السجلات المباشرة؛ تشير رسالة \"unknown client\" إلى عدم مطابقة عنوان IP للراوتر المسجل."
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  const setup = source.slice(source.indexOf('export const SETUP_STEPS:'), source.indexOf('\nconst S = {'));
  assert.equal((setup.match(/title:/g) || []).length, 14);
  assert.equal((setup.match(/detail:/g) || []).length, 14);
  assert.deepEqual(Array.from(setup.matchAll(/href: '([^']+)'/g), m => m[1]), ["/admin/management","/admin/system","/admin/settings/cron","/admin/settings/company","/admin/network/vpn-server","/admin/network/vpn-client","/admin/network/routers","/admin/freeradius/status","/admin/freeradius/radtest","/admin/pppoe/areas","/admin/pppoe/profiles","/admin/pppoe/users","/admin/settings/isolation","/admin/settings/isolation/mikrotik","/admin/payment-gateway","/admin/payment/bank-accounts","/admin/settings/whatsapp","/admin/settings/email","/admin/hotspot/profile","/admin/hotspot/voucher","/admin/hotspot/agent","/admin/management","/admin/technicians","/admin/collectors","/admin/settings/telegram","/admin/settings/database","/admin/freeradius/backup","/admin/settings/security","/admin/settings/cron"]);
});


test('Guide reference sections use Arabic and retain troubleshooting routes', () => {
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  const glossary = source.slice(source.indexOf('export const GLOSSARY:'), source.indexOf('export interface AppGuide'));
  const apps = source.slice(source.indexOf('export const APPS:'), source.indexOf('export const APPS_NOTE'));
  const troubleshooting = source.slice(source.indexOf('export const TROUBLESHOOTING:'));
  assert.equal((glossary.match(/term:/g) || []).length, 17);
  assert.equal((apps.match(/forWho:/g) || []).length, 4);
  assert.equal((troubleshooting.match(/problem:/g) || []).length, 6);
  assert.deepEqual(Array.from(troubleshooting.matchAll(/href: '([^']+)'/g), m => m[1]), ["/admin/freeradius/status","/admin/settings/company","/admin/settings/cron","/admin/settings/cron","/admin/settings/isolation","/admin/olt/monitoring"]);
  for (const block of [glossary, apps, troubleshooting]) assert.ok(/[\u0600-\u06ff]/.test(block));
  assert.ok(troubleshooting.includes('unknown client'));
  assert.ok(troubleshooting.includes('salfanet-cron'));
});
