#!/bin/bash
# Installed root-owned. The only arguments are the confirmed commit and digest.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin
umask 077
STATE=/var/lib/hadramout-update
[ "$(id -u)" = 0 ] && [ "$#" = 2 ] || exit 2
[[ "$1" =~ ^[a-f0-9]{40}$ && "$2" =~ ^[a-f0-9]{64}$ ]] || exit 2
[ -f /etc/hadramout-update/app-user ] && [ -d "$STATE/private" ] || exit 1
exec 9>"$STATE/private/request.lock"
flock -n 9 || exit 1
[ ! -e "$STATE/private/swap.journal" ] || exit 1
case "$(systemctl show -p ActiveState --value hadramout-update.service)" in
  inactive|failed) ;; *) exit 1;; esac
# Reject a request still waiting for service start.
if [ -f "$STATE/status.json" ] && grep -q '"phase":"running"' "$STATE/status.json"; then exit 1; fi
tmp=$(mktemp "$STATE/private/request.XXXXXX")
printf '%s\n%s\n' "$1" "$2" >"$tmp"
mv -T "$tmp" "$STATE/private/request"
tmp=$(mktemp "$STATE/.status.XXXXXX")
printf '{"phase":"running","step":"preflight","targetCommit":"%s","startedAt":%s}\n' "$1" "$(date +%s)" >"$tmp"
chmod 644 "$tmp"
mv -T "$tmp" "$STATE/status.json"
sync -f "$STATE"
if ! systemctl start --no-block hadramout-update.service; then
  tmp=$(mktemp "$STATE/.status.XXXXXX")
  printf '{"phase":"error","step":"preflight","targetCommit":"%s","errorCode":"preflight"}\n' "$1" >"$tmp"
  chmod 644 "$tmp"
  mv -T "$tmp" "$STATE/status.json"
  exit 1
fi
