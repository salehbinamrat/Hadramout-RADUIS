#!/bin/bash
# CI-only readiness probes: do not replay setup, package installs or update requests.
wait_guest_ready() {
  local previous=$1 id stable="" attempt
  local attempts=180
  if [ "$#" -ge 2 ];then attempts=$2;fi
  for ((attempt=1;attempt<=attempts;attempt++));do
    id=$(guest 'cat /proc/sys/kernel/random/boot_id && systemctl is-active --quiet ssh.service' 2>/dev/null) || id=
    if [[ "$id" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$ && "$id" != "$previous" ]];then
      if [ "$id" = "$stable" ];then printf '%s\n' "$id";return 0;fi
      stable=$id
    else
      stable=""
    fi
    sleep 2
  done
  return 1
}
wait_cloud_init_ready() {
  local attempt
  for ((attempt=1;attempt<=180;attempt++));do
    # Read-only readiness; do not retry any mutating operation.
    if guest 'set -o pipefail; sudo -n cloud-init status --format json | python3 -c '"'"'import json,sys;sys.exit(json.load(sys.stdin).get("status") != "done")'"'"' && systemctl is-active --quiet ssh.service' >/dev/null 2>&1;then return 0;fi
    sleep 2
  done
  return 1
}
