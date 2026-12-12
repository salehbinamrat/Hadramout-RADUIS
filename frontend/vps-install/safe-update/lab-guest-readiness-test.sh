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

# Regression: both VM jobs previously reused the scenario variable for QEMU's
# accelerator and failed after expensive runtime setup. Verify the actual host
# dispatch lines in both scenarios, with both accelerator values, without booting.
runner="$(dirname "$0")/debian-vm-reboot-test.sh"
bash -n "$runner"
bash -n "$(dirname "$0")/debian-vm-full-worker-guest.sh"
bash -n "$(dirname "$0")/debian-vm-panel-update-guest.sh"
scenario_header=$(grep -F 'readonly upgrade_scenario=' "$runner")
setup_dispatch=$(grep -F 'then service_guest setup-current;else service_guest setup;fi' "$runner")
bootstrap_dispatch=$(grep -F 'guest "sudo bash /opt/hadramout-reboot-fixture/debian-vm-full-worker-guest.sh' "$runner")
panel_dispatch=$(grep -F 'guest "sudo bash /opt/hadramout-reboot-fixture/debian-vm-panel-update-guest.sh' "$runner")
for scenario in legacy current-host;do
  for accelerator in tcg kvm;do
    actual=$(SCENARIO_HEADER="$scenario_header" SETUP_DISPATCH="$setup_dispatch" BOOTSTRAP_DISPATCH="$bootstrap_dispatch" PANEL_DISPATCH="$panel_dispatch" ACCELERATOR="$accelerator" bash -eu -c '
      set -- "$1";
      eval "$SCENARIO_HEADER";
      accel_mode="$ACCELERATOR";
      service_guest(){ printf "setup=%s\n" "$1"; }
      guest(){ printf "guest=%s\n" "${1##* }"; }
      eval "$SETUP_DISPATCH";eval "$BOOTSTRAP_DISPATCH";eval "$PANEL_DISPATCH"
    ' bash "$scenario" 2>/dev/null) || exit 1
    expected_setup=setup;[ "$scenario" != current-host ] || expected_setup=setup-current
    [ "$actual" = "$(printf 'setup=%s\nguest=%s\nguest=%s\n' "$expected_setup" "$scenario" "$scenario")" ]
  done
done
echo 'PASS: legacy/current-host dispatch remains independent of KVM/TCG accelerator.'
