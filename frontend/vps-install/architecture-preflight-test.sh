#!/usr/bin/env bash
# Run natively in Debian 12/13 containers on both supported runner architectures.
set -euo pipefail
script="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/architecture-preflight.sh"
expected="${1:?expected Debian architecture}"
case "$expected" in arm64|amd64) ;; *) exit 2;; esac
test "$(dpkg --print-architecture)" = "$expected"
case "$expected:$(uname -m)" in arm64:aarch64|amd64:x86_64) ;; *) exit 1;; esac
bash -n "$script"
bash "$script" --help
if bash "$script" /nonexistent-hadramout-preflight-test; then exit 1; else test "$?" -eq 2; fi
# Real kernel/userspace, OS, memory and volume probes; hosted runner disks vary.
set +e
out="$(bash "$script" / 2>&1)"
rc=$?
set -e
printf '%s\n' "$out"
grep -F "Debian architecture: $expected" <<<"$out"
grep -E '^OS: debian (12|13)$' <<<"$out"
if [ "$rc" -eq 1 ]; then
    # A small runner is a legitimate storage failure, never a successful host.
    grep -F 'FAIL: below the initial laboratory target of 20 GiB free storage' <<<"$out"
    test "$(grep -c '^FAIL:' <<<"$out")" -eq 1
    grep -F 'PREFLIGHT FAILED' <<<"$out"
elif [ "$rc" -eq 0 ]; then
    grep -F 'PREFLIGHT PASSED' <<<"$out"
else
    exit "$rc"
fi
# Deliberately mismatch dpkg architecture, leaving all other host probes real.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
other=arm64
[ "$expected" = arm64 ] && other=amd64
printf '#!/bin/sh\nprintf "%%s\\n" "%s"\n' "$other" > "$tmp/dpkg"
chmod +x "$tmp/dpkg"
set +e
out="$(PATH="$tmp:$PATH" bash "$script" / 2>&1)"
rc=$?
set -e
test "$rc" -eq 1
grep -F 'FAIL: requires a matching ARM64 or AMD64 kernel and Debian userspace' <<<"$out"
echo "Native architecture qualification checks completed for $expected"
