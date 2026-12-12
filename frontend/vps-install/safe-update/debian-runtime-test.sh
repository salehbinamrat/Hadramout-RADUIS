#!/bin/bash
# CI-only Debian container. Actual candidate Next.js apps, PM2, MariaDB,
# Nginx and FreeRADIUS. This is not a production installer or full VM upgrade.
set -Eeuo pipefail
umask 077
[ "${GITHUB_ACTIONS:-}" = true ] && [ -f /etc/debian_version ] && [ "$(id -u)" = 0 ] || exit 2
[ ! -d /var/www/salfanet-radius ] && [ "$(ps -p 1 -o comm=)" != systemd ] || exit 2
ROOT=$(pwd -P)
# Checkout sets safe.directory in a temporary HOME that is not retained by the
# container's next step. Trust only this exact CI checkout, never a wildcard.
[ -n "${GITHUB_WORKSPACE:-}" ] && [ "$ROOT" = "$(realpath "$GITHUB_WORKSPACE")" ] && [ -d "$ROOT/.git" ] || exit 2
git config --global --add safe.directory "$ROOT"
tool="$ROOT/frontend/vps-install/safe-update"
source "$tool/http-health.sh"
DIR=$(mktemp -d)
export PM2_HOME="$DIR/pm2"
radius_pid=
cleanup() {
  if [ -S "$PM2_HOME/rpc.sock" ]; then pm2 kill >/dev/null 2>&1 || true;fi
  if [ -f "$DIR/nginx.pid" ]; then nginx -p "$DIR/" -c "$DIR/nginx.conf" -s quit >/dev/null 2>&1 || true;fi
  if [ -n "$radius_pid" ]; then kill "$radius_pid" 2>/dev/null || true;wait "$radius_pid" 2>/dev/null || true;fi
  rm -rf -- "$DIR"
}
trap cleanup EXIT
trap 'echo "Runtime fixture failed at line $LINENO" >&2; if [ -S "$PM2_HOME/rpc.sock" ]; then pm2 list || true;pm2 logs --nostream --lines 15 || true;fi' ERR
target=$(git -C "$ROOT" rev-parse HEAD)
[[ "$target" =~ ^[a-f0-9]{40}$ ]]
source "$tool/schema-compat-fixture.sh"
export NEXTAUTH_SECRET="$(openssl rand -hex 32)"
export CRON_SECRET="$(openssl rand -hex 32)"
export NEXTAUTH_URL=http://127.0.0.1:18080
export NEXT_TELEMETRY_DISABLED=1
export DATABASE_URL=mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime
service mariadb start
mariadb -uroot <<'SQL'
CREATE DATABASE hadramout_runtime;
CREATE USER 'fixture'@'127.0.0.1' IDENTIFIED BY 'fixture';
GRANT ALL PRIVILEGES ON hadramout_runtime.* TO 'fixture'@'127.0.0.1';
SQL
pnpm install --frozen-lockfile
pnpm --filter @salfanet/shared-types build
pnpm --filter @salfanet/backend exec prisma generate
# Only the disposable fixture DB: prove the additive change on the old schema first.
if [ "$schema_mode" = starlink-additive ]; then
  pnpm --filter @salfanet/backend exec prisma db push --schema "$DIR/legacy-schema.prisma" --skip-generate
  mariadb -uroot hadramout_runtime -e "INSERT INTO radcheck (username,attribute,op,value) VALUES ('ci_schema_card','Cleartext-Password',':=','schema-fixture-only')"
  [ "$(mariadb -uroot -N -B hadramout_runtime -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='hadramout_runtime' AND table_name='starlink_terminals'")" = 0 ]
fi
pnpm --filter @salfanet/backend exec prisma db push --skip-generate
if [ "$schema_mode" = starlink-additive ]; then
  [ "$(mariadb -uroot -N -B hadramout_runtime -e "SELECT COUNT(*) FROM radcheck WHERE username='ci_schema_card' AND value='schema-fixture-only'")" = 1 ]
  [ "$(mariadb -uroot -N -B hadramout_runtime -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='hadramout_runtime' AND table_name='starlink_terminals'")" = 1 ]
  echo 'PASS: additive Starlink table created from legacy schema; existing RADIUS row retained.'
fi
pnpm --filter @salfanet/backend exec prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code
# Match the worker: use unreachable build database; runtime must connect to fixture.
NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT="$target" DATABASE_URL=mysql://build:build@127.0.0.1:1/build pnpm --filter @salfanet/backend build
NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT="$target" DATABASE_URL=mysql://build:build@127.0.0.1:1/build pnpm --filter @salfanet/frontend build
for part in backend frontend; do
  out="$ROOT/$part/.next/standalone/$part"
  [ -f "$out/server.js" ]
  if [ -d "$ROOT/$part/public" ]; then mkdir -p "$out/public";cp -a "$ROOT/$part/public/." "$out/public/";fi
  mkdir -p "$out/.next"
  cp -a "$ROOT/$part/.next/static" "$out/.next/"
done
# The build SHA must come from the candidate build, not a supplied runtime value.
unset NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT
PORT=3001 HOSTNAME=127.0.0.1 pm2 start "$ROOT/backend/.next/standalone/backend/server.js" --name hadramout-fixture-backend --cwd "$ROOT/backend/.next/standalone/backend"
PORT=3000 HOSTNAME=127.0.0.1 pm2 start "$ROOT/frontend/.next/standalone/frontend/server.js" --name hadramout-fixture-frontend --cwd "$ROOT/frontend/.next/standalone/frontend"
cat >"$DIR/nginx.conf" <<EOF
pid $DIR/nginx.pid;
error_log $DIR/nginx.log;
events {}
http {
  access_log off;
  server {
    listen 127.0.0.1:18080;
    location /api/auth/ { proxy_pass http://127.0.0.1:3000; }
    location /api/ { proxy_pass http://127.0.0.1:3001; }
    location / { proxy_pass http://127.0.0.1:3000; }
  }
}
EOF
nginx -p "$DIR/" -c "$DIR/nginx.conf" -t
nginx -p "$DIR/" -c "$DIR/nginx.conf"
origin=http://127.0.0.1:18080
frontend_commit() {
  curl --noproxy '*' -fsS --max-time 3 http://127.0.0.1:3000/api/hadramout-health |
    node -e 'let s="";process.stdin.on("data",x=>s+=x);process.stdin.on("end",()=>{try{if(JSON.parse(s).commit!==process.argv[1])process.exit(1)}catch{process.exit(1)}})' "$target"
}
wait_healthy() {
  for i in $(seq 1 60); do
    if verify_proxy_health "$target" "$origin" && frontend_commit; then return 0;fi
    sleep 2
  done
  return 1
}
wait_healthy
pm2 jlist | node -e 'let s="";process.stdin.on("data",x=>s+=x);process.stdin.on("end",()=>{const p=JSON.parse(s);for(const n of ["hadramout-fixture-backend","hadramout-fixture-frontend"])if(!p.some(x=>x.name===n&&x.pm2_env.status==="online"))process.exit(1)})'
# Exercise actual production API route through Nginx: unauthenticated reads and writes must be denied.
route="$origin/api/admin/system/changelog"
[ "$(curl --noproxy '*' -sS --max-time 10 -o /dev/null -w '%{http_code}' "$route?action=status")" = 401 ]
[ "$(curl --noproxy '*' -sS --max-time 10 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"action":"update"}' "$route")" = 401 ]
# Real authenticated authorization using synthetic DB users and short-lived signed fixture sessions.
node "$ROOT/backend/tests/server-update-auth-fixture.mjs" "$origin"
# Actual DB outage must make the real health API fail closed, then recover.
service mariadb stop
failed=false
for i in $(seq 1 20); do
  code=$(curl --noproxy '*' -sS --max-time 10 -o /dev/null -w '%{http_code}' "$origin/api/health" || true)
  if [ "$code" = 503 ]; then failed=true;break;fi
  sleep 2
done
[ "$failed" = true ]
if verify_proxy_health "$target" "$origin"; then exit 1;fi
service mariadb start
wait_healthy
# Actual FreeRADIUS PAP request with CI-only test account; no live NAS or subscriber.
printf '\nhadramout_ci Cleartext-Password := "fixture-radius-only"\n' >> /etc/freeradius/3.0/mods-config/files/authorize
# Exercise the same SQL credential module as deployment on a dedicated CI-only
# loopback virtual server, without modifying the default fixture listener.
cp "$ROOT/backend/freeradius-config/mods-available/sql" /etc/freeradius/3.0/mods-available/sql
sed -i -e 's/server = "localhost"/server = "127.0.0.1"/' -e 's/login = "salfanet_user"/login = "fixture"/' -e 's/password = "salfanetradius123"/password = "fixture"/' -e 's/radius_db = "salfanet_radius"/radius_db = "hadramout_runtime"/' /etc/freeradius/3.0/mods-available/sql
ln -sf ../mods-available/sql /etc/freeradius/3.0/mods-enabled/sql
cat >/etc/freeradius/3.0/sites-enabled/hadramout-ci-voucher <<'RADIUS'
server hadramout-ci-voucher {
  listen {
    type = auth
    ipaddr = 127.0.0.1
    port = 18129
  }
  authorize {
    chap
    sql
    pap
  }
  authenticate {
    Auth-Type PAP {
      pap
    }
    Auth-Type CHAP {
      chap
    }
  }
}
RADIUS
# Exercise the exact shipped policy and REST module on an additional CI-only
# loopback listener. Only the listener identity/ports and module instance name differ.
sed 's/^rest {/rest hadramout_p0_rest {/' "$ROOT/backend/freeradius-config/mods-available/rest" >/etc/freeradius/3.0/mods-enabled/hadramout-p0-rest
python3 - "$ROOT/backend/freeradius-config/sites-available/default" <<'PY'
import sys
from pathlib import Path
s=Path(sys.argv[1]).read_text()
assert s.count('port = 0')==2
s=s.replace('server default {','server hadramout-p0 {',1).replace('ipaddr = *','ipaddr = 127.0.0.1').replace('port = 0','port = 18130',1).replace('port = 0','port = 18131',1)
s=s.replace('        rest {','        hadramout_p0_rest {').replace('        -rest\n','        -hadramout_p0_rest\n')
Path('/etc/freeradius/3.0/sites-enabled/hadramout-p0').write_text(s)
PY
# Lab-only qualification of reviewed distro SQL updates. Preserve the
# original and require a separate output, then validate with freeradius -XC.
queries=/etc/freeradius/3.0/mods-config/sql/main/mysql/queries.conf
python3 "$ROOT/backend/freeradius-config/accounting-query-candidate.py" "$queries" "$DIR/accounting-queries.conf"
cp "$queries" "$DIR/accounting-queries.original"
cat "$DIR/accounting-queries.conf" >"$queries"
freeradius -XC >"$DIR/radius-check.log" 2>&1 || { cat "$DIR/radius-check.log"; exit 1; }
freeradius -f >"$DIR/radius.log" 2>&1 &
radius_pid=$!
accepted=false
for i in $(seq 1 15); do
  result=$(timeout 5 radtest -t pap hadramout_ci fixture-radius-only 127.0.0.1 0 testing123 2>&1 || true)
  if grep -Eq '^[[:space:]]*Received Access-Accept Id [0-9]+' <<<"$result"; then accepted=true;break;fi
  kill -0 "$radius_pid"
  sleep 1
done
[ "$accepted" = true ] || { cat "$DIR/radius-check.log" "$DIR/radius.log";exit 1; }
result=$(timeout 5 radtest -t pap hadramout_ci incorrect-fixture-password 127.0.0.1 0 testing123 2>&1 || true)
grep -Eq '^[[:space:]]*Received Access-Reject Id [0-9]+' <<<"$result"
node "$ROOT/backend/tests/session-export-runtime-fixture.mjs" "$origin"
node "$ROOT/backend/tests/voucher-list-runtime-fixture.mjs" "$origin"
(cd "$ROOT/backend" && pnpm exec tsx tests/p0-voucher-transaction-fixture.ts)
(cd "$ROOT/backend" && pnpm exec tsx tests/p0-radius-packet-fixture.ts)
(cd "$ROOT/backend" && pnpm exec tsx tests/p0-accounting-replay-fixture.ts)
wait_healthy
echo 'PASS: actual candidate standalone builds, PM2 front/back, Nginx, MariaDB outage/recovery, API auth, and isolated FreeRADIUS accept/reject. Not a full Debian VM upgrade.'
# Run in this same disposable container, keeping MariaDB, Nginx and RADIUS alive.
source "$tool/legacy-switch-test.sh"
