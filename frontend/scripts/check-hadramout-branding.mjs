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


test('Arabic dictionary preserves all keys and placeholders in translated sections', () => {
  const id = JSON.parse(read('frontend/src/locales/id.json'));
  const ar = JSON.parse(read('frontend/src/locales/ar.json'));
  const placeholders = (s) => [...s.matchAll(/\{[^{}]+\}/g)].map(m => m[0]).sort();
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
  for (const section of ['common', 'auth', 'nav', 'dashboard', 'invoices', 'sessions', 'table', 'time', 'errors', 'customerNav', 'hotspot', 'evoucher', 'agent', 'pppoe', 'network', 'settings', 'system', 'radius', 'management', 'keuangan', 'paymentGateway', 'manualPayment', 'manualPayments', 'payment', 'topup', 'laporan', 'invoicesImport', 'notifications', 'customer', 'whatsapp', 'emailSettings', 'customerPush', 'pushNotif', 'technician', 'task', 'ticket', 'inventory', 'techPortal', 'isolation', 'profile', 'userModal', 'referrals', 'isolatedUsers', 'suspendRequests', 'fiberCable', 'fiberCore', 'splicePoint', 'infrastruktur', 'olt', 'error']) {
    checkSection(id[section], ar[section], section);
  }
  assert.match(read('frontend/src/hooks/useTranslation.ts'), /getNestedValue\(arTranslations, key\)/);
});
