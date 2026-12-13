#!/bin/bash
# CI guest only. No diagnostic data is exported from any production server.
set -Eeuo pipefail
umask 077
# Pure allowlisted classifier: do not emit raw log lines or matched text.
classify_build_log() {
  local log=$1 found=false label pattern
  while IFS='|' read -r label pattern; do
    if grep -Eiq -- "$pattern" "$log"; then
      printf '[%s] ' "$label"
      found=true
    fi
  done <<'PATTERNS'
heap-memory|heap out of memory|allocation failed|out of memory
native-crash|SIGTRAP|SIGSEGV|SIGABRT|Trace/breakpoint trap|Fatal error|FATAL ERROR|Segmentation fault
disk-full|ENOSPC|no space left on device
network|ETIMEDOUT|ECONNRESET|EAI_AGAIN|ERR_PNPM_FETCH
native-compiler|gyp ERR|Unable to detect compiler|g\+\+: No such file
database-schema|P1001|P1012|P300|schema drift
package-lifecycle|ELIFECYCLE|ERR_PNPM
process-killed|Killed|SIGKILL
next-worker|Next.js build worker exited|Jest worker encountered|Worker exited|worker process exited
typescript|Type error:|error TS[0-9]{4}
module-resolution|Module not found|Cannot find module|Can't resolve
bundler|WebpackError|webpack errors|Turbopack build failed|Failed to compile
prerender|Error occurred prerendering|Export encountered errors|Failed to collect page data|Failed to generate static paths
font-fetch|next/font|Failed to fetch.*font
permissions|EACCES|EPERM|Permission denied
lockfile-integrity|ERR_PNPM_TARBALL_INTEGRITY|ERR_PNPM_LOCKFILE|ERR_PNPM_OUTDATED_LOCKFILE
timeout|timed out|TimeoutError|exceeded.*timeout
PATTERNS
  if ! "$found"; then printf '[unclassified]'; fi
  printf '\n'
}
# Exercise the exact classifier on synthetic input before privileged VM work.
if [ "${1:-}" = self-test ]; then
  d=$(mktemp -d)
  trap 'rm -rf -- "$d"' EXIT
  printf '%s\n' 'Next.js build worker exited with code: 1 and signal: null' 'Type error: private-fixture-sentinel' 'ELIFECYCLE private-fixture-sentinel' >"$d/log"
  result=$(classify_build_log "$d/log")
  [[ "$result" == *'[next-worker]'* && "$result" == *'[typescript]'* && "$result" == *'[package-lifecycle]'* && "$result" != *private-fixture-sentinel* ]]
  printf '%s\n' 'Error occurred prerendering page private-fixture-sentinel' 'Module not found: private-fixture-sentinel' 'Failed to fetch font' >"$d/log"
  result=$(classify_build_log "$d/log")
  [[ "$result" == *'[prerender]'* && "$result" == *'[module-resolution]'* && "$result" == *'[font-fetch]'* && "$result" != *private-fixture-sentinel* ]]
  printf '%s\n' 'unknown private-fixture-sentinel' >"$d/log"
  [ "$(classify_build_log "$d/log")" = '[unclassified]' ]
  echo 'PASS: build diagnostic categories are useful and never expose raw log text.'
  exit 0
fi
[ "$(id -u)" = 0 ] && [ "$(hostname)" = hadramout-reboot-lab ] && [ -f /opt/hadramout-reboot-fixture/isolated-guest ] || exit 2
tool=/opt/hadramout-reboot-fixture
dir=/home/labapp/.hadramout-build-diagnostics
case "${1:-}" in
setup)
  [ ! -e /usr/local/bin/pnpm.lab-real ] && [ -L /usr/local/bin/pnpm ]
  # Native optional addons previously lacked a C/C++ compiler.
  runuser -u labapp -- bash -ec 'd=$(mktemp -d);trap "rm -rf -- \"$d\"" EXIT;printf "int main(){return 0;}\n" >"$d/main.cpp";g++ "$d/main.cpp" -o "$d/check";"$d/check";gcc --version >/dev/null;make --version >/dev/null;python3 --version >/dev/null'
  echo 'PASS: unprivileged native compiler and build tools work.'
  # Bound memory-pressure mitigation in the disposable VM; never change host.
  if [ "$(swapon --noheadings --show=NAME | wc -l)" = 0 ];then
    [ ! -e /var/lib/hadramout-lab.swap ]
    [ "$(df -Pk /var/lib | awk 'NR==2{print $4}')" -ge 8388608 ]
    fallocate -l 2G /var/lib/hadramout-lab.swap
    chmod 600 /var/lib/hadramout-lab.swap
    mkswap /var/lib/hadramout-lab.swap >/dev/null
    swapon /var/lib/hadramout-lab.swap
    # Reboot recovery occurs before the full worker; keep swap across that reboot.
    printf '/var/lib/hadramout-lab.swap none swap sw 0 0\n' >>/etc/fstab
  fi
  swapon --show=SIZE --noheadings
  install -d -m 700 -o labapp -g labapp "$dir"
  mv -T /usr/local/bin/pnpm /usr/local/bin/pnpm.lab-real
  install -m 755 "$tool/lab-pnpm-wrapper.sh" /usr/local/bin/pnpm
  expected=$(runuser -u labapp -- /usr/local/bin/pnpm.lab-real --version)
  [[ "$expected" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
  [ "$(runuser -u labapp -- /usr/local/bin/pnpm --version)" = "$expected" ]
  [ "$(runuser -u labapp -- /usr/local/bin/pnpm -v)" = "$expected" ]
  echo "PASS: wrapped pnpm preserves real version stdout ($expected) before application build."
  ;;
report)
  # Output controlled labels and diagnostic categories, not raw command output,
  # environment, tokens, credentials or database contents.
  if [ -f "$dir/summary" ];then runuser -u labapp -- tail -n 30 "$dir/summary";fi
  shopt -s nullglob
  for log in "$dir"/*.log;do
    name=$(basename "$log")
    [[ "$name" =~ ^(stage|installed|other)-[a-z-]+-[A-Za-z0-9]+\.log$ ]] || continue
    printf 'diagnostic %s: ' "$name"
    # Read the labapp-owned log as that user, not as root. Classify from a
    # private copy created in the root-owned guest temp directory.
    safe_log=$(mktemp)
    if runuser -u labapp -- cat -- "$log" >"$safe_log"; then
      classify_build_log "$safe_log"
    else
      printf '[unreadable]\n'
    fi
    rm -f -- "$safe_log"
  done
  # Do not print report contents (may contain environment and synthetic credentials).
  reports=("$dir"/report.*.json)
  printf 'Node fatal report count: %s\n' "${#reports[@]}"
  free -m
  df -Pk /var/www /var/lib/hadramout-update
  journalctl -k -n 300 --no-pager | grep -Ei 'oom-kill|out of memory|killed process|trap int3' | tail -n 10 || true
  ;;
*) exit 2;;
esac
