#!/bin/bash
set -Eeuo pipefail
source "$(dirname "$0")/lab-guest-readiness.sh"
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
a=11111111-1111-1111-1111-111111111111
b=22222222-2222-2222-2222-222222222222
sleep(){ :; }
guest(){
  local n
  n=$(cat "$d/count");n=$((n+1));printf '%s\n' "$n" >"$d/count"
  case "$n" in
    1) printf '%s\n' "$a";;
    2) printf '%s\n' "$b";;
    3) return 255;;
    4|5) printf '%s\n' "$b";;
    *) return 1;;
  esac
}
echo 0 >"$d/count"
[ "$(wait_guest_ready "$a" 5)" = "$b" ]
[ "$(cat "$d/count")" = 5 ]
echo 0 >"$d/count"
if wait_guest_ready "$a" 4;then exit 1;fi
guest(){ local n;n=$(cat "$d/count");n=$((n+1));echo "$n" >"$d/count"; [ "$n" -ge 3 ]; }
echo 0 >"$d/count"
wait_cloud_init_ready
[ "$(cat "$d/count")" = 3 ]
echo 'PASS: new boot identity requires two consecutive successful probes; transient SSH loss resets readiness; cloud-init read-only readiness is retried.'
