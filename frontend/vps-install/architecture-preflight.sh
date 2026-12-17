#!/usr/bin/env bash
# Read-only qualification of a Debian ARM64 or AMD64 host before installation.
set -eu
if [ "${1:-}" = "--help" ]; then
    printf '%s\n' "Usage: bash architecture-preflight.sh [existing-data-directory]" "Checks architecture, Debian version, memory and free disk space. Does not install or change anything."
    exit 0
fi
if [ "$#" -gt 1 ]; then
    printf '%s\n' "ERROR: expected at most one data directory" >&2
    exit 2
fi
target="${1:-/}"
if [ ! -d "$target" ]; then
    printf '%s\n' "ERROR: data directory does not exist" >&2
    exit 2
fi
for cmd in uname dpkg awk df; do
    command -v "$cmd" >/dev/null 2>&1 || { printf 'ERROR: missing command %s\n' "$cmd" >&2; exit 2; }
done
if [ ! -r /etc/os-release ] || [ ! -r /proc/meminfo ]; then
    printf '%s\n' "ERROR: Linux host metadata unavailable" >&2
    exit 2
fi
# System-provided operating system identification.
. /etc/os-release
machine="$(uname -m)"
arch="$(dpkg --print-architecture)"
ram_kib="$(awk '$1 == "MemTotal:" {print $2; exit}' /proc/meminfo)"
free_kib="$(df -Pk -- "$target" | awk 'NR > 1 {v=$4} END {print v}')"
case "$ram_kib" in ''|*[!0-9]*) printf '%s\n' "ERROR: cannot determine RAM" >&2; exit 2;; esac
case "$free_kib" in ''|*[!0-9]*) printf '%s\n' "ERROR: cannot determine free storage" >&2; exit 2;; esac
printf 'Kernel architecture: %s\nDebian architecture: %s\nOS: %s %s\nRAM MiB: %s\nFree data volume MiB: %s\n' "$machine" "$arch" "${ID:-unknown}" "${VERSION_ID:-unknown}" "$((ram_kib / 1024))" "$((free_kib / 1024))"
failed=0
case "$machine:$arch" in
    aarch64:arm64|x86_64:amd64) ;;
    *) printf '%s\n' "FAIL: requires a matching ARM64 or AMD64 kernel and Debian userspace"; failed=1;;
esac
case "${ID:-}:${VERSION_ID:-}" in
    debian:12|debian:13) ;;
    *) printf '%s\n' "FAIL: requires Debian 12 or 13 (including compatible Armbian Debian base)"; failed=1;;
esac
# Conservative initial laboratory thresholds, not demonstrated production limits.
if [ "$ram_kib" -lt 4194304 ]; then
    printf '%s\n' "WARN: below the initial laboratory target of 4 GiB RAM"
fi
if [ "$free_kib" -lt 20971520 ]; then
    printf '%s\n' "FAIL: below the initial laboratory target of 20 GiB free storage"
    failed=1
fi
if command -v lsblk >/dev/null 2>&1; then
    printf '%s\n' "Storage inventory (verify the selected data volume is actually on NVMe):"
    lsblk -o NAME,TYPE,SIZE,ROTA,TRAN,MOUNTPOINT
fi
if [ "$failed" -ne 0 ]; then
    printf '%s\n' "PREFLIGHT FAILED — do not install using this qualification result."
    exit 1
fi
printf '%s\n' "PREFLIGHT PASSED — host prerequisites only; installation, RADIUS, storage durability and performance still require testing."
