#!/bin/bash
# Subsequent update via the REAL authenticated admin API, on disposable guest.
# Only release transport is synthetic. No production code or release is changed.
set -Eeuo pipefail
umask 077
[ "$(id -u)" = 0 ] && [ "$(hostname)" = hadramout-reboot-lab ] && [ -f /opt/hadramout-reboot-fixture/isolated-guest ] || exit 2
[ -f /etc/debian_version ] && [ "$(ps -p 1 -o comm=)" = systemd ] || exit 2
tool=/opt/hadramout-reboot-fixture
state=/var/lib/hadramout-update
private=$state/private
lib=/usr/local/lib/hadramout-update
app=/var/www/salfanet-radius
baseline=44e86965c5b95971086913b28f897bf9bc97226d
target=c15e879c81bd271ca31f522ac0a3b9af97473213
tree=5384c045edbb4744e36ee3618f77f45acfb55e6f
as_app(){ runuser -u labapp -- env -i HOME=/home/labapp USER=labapp LOGNAME=labapp PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin LANG=C.UTF-8 GIT_TERMINAL_PROMPT=0 "$@"; }
source "$lib/http-health.sh"
[ ! -e "$private/swap.journal" ] && grep -q '"phase":"done"' "$state/status.json"
[ "$(as_app git -C "$app" rev-parse HEAD)" = "$baseline" ]
as_app git -C "$app" fetch --quiet origin refs/heads/main:refs/remotes/origin/main
as_app git -C "$app" merge-base --is-ancestor "$target" refs/remotes/origin/main
as_app git -C "$app" merge-base --is-ancestor "$baseline" "$target"
[ "$(as_app git -C "$app" rev-parse "$target^{tree}")" = "$tree" ]
as_app git -C "$app" diff --quiet "$baseline" "$target" -- backend/prisma frontend/prisma deploy/freeradius
digest=$(as_app git -C "$app" archive --format=tar "$target" | sha256sum | cut -d' ' -f1)
[[ "$digest" =~ ^[a-f0-9]{64}$ ]]
# Root worker and separate real backend see identical fixture approval bytes.
printf '{"repository":"salehbinamrat/Hadramout-RADUIS","branch":"main","commit":"%s","tree":"%s","archiveSha256":"%s","schemaPolicy":"unchanged","labAccepted":true}\n' "$target" "$tree" "$digest" >"$private/lab-approval.json"
install -m 644 "$private/lab-approval.json" "$lib/lab-panel-approval.json"
install -m 644 "$tool/lab-panel-approval.cjs" "$lib/lab-panel-approval.cjs"
install -m 644 "$tool/lab-panel-client.mjs" "$lib/lab-panel-client.mjs"
# Same narrowly scoped sudo permission as production bootstrap. No general sudo.
rule=/etc/sudoers.d/hadramout-update
[ "$(stat -c '%u:%a' "$rule")" = 0:440 ]
visudo -cf "$rule" >/dev/null
grep -Fx 'labapp ALL=(root) NOPASSWD: /usr/local/sbin/hadramout-update-request' "$rule"
# Use the real installed bootstrap rule; do not add a lab sudo grant.
# Keep real PM2 services unchanged and network-confined. An extra real Next.js
# backend instance uses the lab-only preload and can fetch public Git history.
# Both the synthetic approval and test API listener are restricted to the VM.
cat >/etc/nginx/conf.d/hadramout-panel-lab.conf <<'NGINX'
server {
 listen 127.0.0.1:18082;
 server_name _;
 location = /api/admin/system/changelog { proxy_pass http://127.0.0.1:3002; }
 location / { return 404; }
}
NGINX
nginx -t
systemctl reload nginx
cleanup(){
  systemctl stop hadramout-panel-lab.service >/dev/null 2>&1 || true
  rm -f /etc/nginx/conf.d/hadramout-panel-lab.conf "$lib/lab-panel-approval.json" "$lib/lab-panel-approval.cjs"
  nginx -t >/dev/null 2>&1 && systemctl reload nginx || true
}
trap cleanup EXIT
trap 'echo "Panel fixture failure at line $LINENO" >&2; cat "$state/status.json" >&2 || true;systemctl status hadramout-panel-lab.service --no-pager >&2 || true; bash "$tool/lab-build-diagnostics.sh" report >&2 || true' ERR
out="$app/backend/.next/standalone/backend"
systemd-run --unit=hadramout-panel-lab --uid=labapp --gid=labapp \
  --property="WorkingDirectory=$out" --setenv=HOME=/home/labapp --setenv=PATH=/usr/local/bin:/usr/bin:/bin \
  --setenv=PORT=3002 --setenv=HOSTNAME=127.0.0.1 --setenv=NODE_ENV=production \
  --setenv=NODE_OPTIONS=--require=/usr/local/lib/hadramout-update/lab-panel-approval.cjs \
  /usr/local/bin/node "$out/server.js"
ready=false
for _ in $(seq 1 60);do
  code=$(curl --noproxy '*' -sS --max-time 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:18082/api/admin/system/changelog || true)
  if [ "$code" = 401 ];then ready=true;break;fi
  sleep 2
done
[ "$ready" = true ]
mariadb -uroot hadramout_vm -e "INSERT INTO radreply (username,attribute,op,value) VALUES ('ci_vm_card','Reply-Message','=','second-panel-fixture')"
# No direct root update command: the actual API must hand off via sudo.
as_app node "$lib/lab-panel-client.mjs" submit "$target" "$digest"
systemctl stop hadramout-panel-lab.service
# Update runs independently after the requesting backend exits.
last=""
for _ in $(seq 1 1800);do
  current=$(cat "$state/status.json")
  if [ "$current" != "$last" ];then
    node -e 'const v=JSON.parse(process.argv[1]);console.log("panel worker status:",v.phase,v.step,v.errorCode||"")' "$current"
    last=$current
  fi
  if grep -q "\"targetCommit\":\"$target\"" "$state/status.json" && grep -Eq '"phase":"(done|error)"' "$state/status.json";then
    case "$(systemctl show -p ActiveState --value hadramout-update.service)" in inactive|failed) break;;esac
  fi
  sleep 3
done
grep -q '"phase":"done"' "$state/status.json"
grep -q "\"newCommit\":\"$target\"" "$state/status.json"
[ ! -e "$private/swap.journal" ]
[ "$(as_app git -C "$app" rev-parse HEAD)" = "$target" ]
verify_proxy_health "$target" http://127.0.0.1
as_app node "$lib/lab-panel-client.mjs" verify "$target" "$digest"
[ "$(mariadb -uroot -N -B hadramout_vm -e "SELECT COUNT(*) FROM radreply WHERE username='ci_vm_card' AND value='second-panel-fixture'")" = 1 ]
[ "$(cat /var/data/salfanet/uploads/ci-worker-marker.txt)" = vm-shared-fixture ]
echo 'PASS: subsequent update triggered by real authenticated admin API, not terminal request; worker completed and normal backend reported success.'
echo 'Lab-only approval transport and separate requesting backend; no browser UI click or published production approval.'
