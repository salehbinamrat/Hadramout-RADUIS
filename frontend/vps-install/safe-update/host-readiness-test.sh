#!/bin/bash
set -euo pipefail
tool=$(cd "$(dirname "$0")" && pwd -P)
bash -n "$tool/host-readiness.sh"
source "$tool/host-readiness.sh"
set -euo pipefail
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
app=$d/app
mkdir -p "$app/.git" "$app/frontend" "$app/backend"
printf 'DATABASE_URL=mysql://fixture:fixture@127.0.0.1/db\n' >"$app/.env"
printf 'module.exports={}\n' >"$app/ecosystem.config.js"
ln -s ../.env "$app/frontend/.env"
ln -s ../.env "$app/backend/.env"
layout_ok "$app"
printf 'example\n' >"$app/frontend/.env.example"
layout_ok "$app"
touch "$app/frontend/.env.local"
if layout_ok "$app";then exit 1;fi
rm "$app/frontend/.env.local"
mkdir -p "$app/backend/public/uploads"
touch "$app/backend/public/uploads/local.jpg"
if layout_ok "$app";then exit 1;fi
rm "$app/backend/public/uploads/local.jpg"
layout_ok "$app"
rm "$app/backend/.env"
printf 'different config\n' >"$app/backend/.env"
if layout_ok "$app";then exit 1;fi
rm "$app/backend/.env"
ln -s ../.env "$app/backend/.env"
layout_ok "$app"
[ "$(disk_required_kb 10 20 30)" = 4194534 ]
[ "$(disk_required_kb 0 0 0)" = 4194304 ]
if disk_required_kb bad 0 0;then exit 1;fi
echo 'PASS: readiness layout checks, mismatched config, extra env, local uploads, and disk arithmetic.'
