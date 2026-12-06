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
