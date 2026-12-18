#!/usr/bin/env bash
# Isolated CI container only. Never invoke the production installer.
set -euo pipefail
expected_debian="${1:?Debian version}"
mode="${2:?smoke or full}"
case "$expected_debian:$mode" in 12:smoke|13:full) ;; *) exit 2;; esac
test "$(uname -m)" = aarch64
test "$(dpkg --print-architecture)" = arm64
test "$(node -p 'process.arch')" = arm64
. /etc/os-release
test "$ID:$VERSION_ID" = "debian:$expected_debian"
node --version
openssl version
# Copy the tracked checkout into isolated writable storage; never reuse host modules.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/app"
tar -C /source --exclude='./.git' --exclude='./node_modules' --exclude='./backend/node_modules' --exclude='./frontend/node_modules' --exclude='./backend/.next' --exclude='./frontend/.next' -cf - . | tar -C "$tmp/app" -xf -
cd "$tmp/app"
package_manager="$(node -p "require('./package.json').packageManager")"
[[ "$package_manager" =~ ^pnpm@[0-9]+\.[0-9]+\.[0-9]+$ ]]
npm install --global "$package_manager" --no-audit --no-fund
test "pnpm@$(pnpm --version)" = "$package_manager"
export DATABASE_URL='mysql://ci:ci@127.0.0.1:3306/hadramout_ci'
export NEXTAUTH_SECRET="$(openssl rand -hex 32)"
export CRON_SECRET="$(openssl rand -hex 32)"
export NEXT_TELEMETRY_DISABLED=1
pnpm --filter @salfanet/backend... --filter @salfanet/frontend... --filter @salfanet/shared-types... install --frozen-lockfile
pnpm --filter @salfanet/backend exec prisma validate
pnpm --filter @salfanet/backend exec prisma generate
pnpm --filter @salfanet/backend exec prisma -v
# Exercise the native Sharp image encoder and verify Prisma's generated client loads.
pnpm --filter @salfanet/backend exec node -e '
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { PrismaClient } = require("@prisma/client");
(async () => {
  const client = new PrismaClient();
  try {
    const png = await sharp({create:{width:2,height:2,channels:3,background:"#800020"}}).png().toBuffer();
    assert.equal(png.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
    assert.equal((await sharp(png).metadata()).width,2);
  } finally { await client.$disconnect(); }
})().catch(e=>{console.error(e); process.exitCode=1;});
'
# Verify the native Next SWC module, not merely the presence of an optional package.
pnpm --filter @salfanet/frontend exec node -e '
const assert = require("node:assert/strict");
const swc = require("node:module").createRequire(require.resolve("next/package.json"))("@next/swc-linux-arm64-gnu");
assert.equal(typeof swc.transformSync,"function");
const result = swc.transformSync("const answer: number = 42;", false, Buffer.from(JSON.stringify({filename:"fixture.ts",jsc:{parser:{syntax:"typescript"}}})));
assert.match(result.code,/42/);
assert.doesNotMatch(result.code,/:\s*number/);
assert.equal(require("node:vm").runInNewContext(result.code + "\nanswer"),42);
'
if [ "$mode" = full ]; then
    pnpm --filter @salfanet/shared-types build
    pnpm --filter @salfanet/backend exec tsx --test tests/isolation-qr-privacy.test.ts tests/cors-policy.test.ts
    pnpm --filter @salfanet/backend build
    pnpm --filter @salfanet/frontend build
    test -f backend/.next/standalone/backend/server.js
    test -f frontend/.next/standalone/frontend/server.js
fi
echo "ARM64 native dependency qualification completed: Debian $expected_debian ($mode)"
