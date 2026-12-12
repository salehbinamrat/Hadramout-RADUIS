#!/bin/bash
# CI-only: boot a disposable Debian guest; never reboot the GitHub host.
set -Eeuo pipefail
umask 077
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] && [ "$(id -u)" != 0 ] || exit 2
readonly upgrade_scenario="${1:-legacy}"
case "$upgrade_scenario" in legacy|current-host) ;; *) echo 'Invalid upgrade scenario' >&2;exit 2;; esac
echo "VM upgrade_scenario=$upgrade_scenario"
tool=$(cd "$(dirname "$0")" && pwd -P)
dir=$(mktemp -d)
cleanup() {
  if [ -s "$dir/qemu.pid" ];then kill "$(cat "$dir/qemu.pid")" 2>/dev/null || true;fi
  rm -rf -- "$dir"
}
trap cleanup EXIT
trap 'echo "VM fixture failed at line $LINENO" >&2; if [ -f "$dir/serial.log" ];then tail -n 80 "$dir/serial.log" >&2;fi' ERR
cd "$dir"
SECONDS=0
base=https://cloud.debian.org/images/cloud/bookworm/latest
image=debian-12-generic-amd64.qcow2
curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location --retry 3 --max-time 300 "$base/SHA512SUMS" -o SHA512SUMS
curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location --retry 3 --max-time 600 "$base/$image" -o "$image"
# Debian's official TLS checksum list, restricted to the exact selected image.
awk -v n="$image" '$2==n || $2=="*"n {print}' SHA512SUMS > selected.sha512
[ "$(wc -l <selected.sha512)" = 1 ]
sha512sum -c selected.sha512
cat selected.sha512
qemu-img create -f qcow2 -F qcow2 -b "$dir/$image" "$dir/guest.qcow2"
qemu-img resize "$dir/guest.qcow2" 64G
ssh-keygen -q -t ed25519 -N '' -f "$dir/ssh-key"
cat >user-data <<EOF
#cloud-config
hostname: hadramout-reboot-lab
users:
  - name: laboperator
    shell: /bin/bash
    sudo: ALL=(ALL) NOPASSWD:ALL
    lock_passwd: true
    ssh_authorized_keys:
      - $(cat ssh-key.pub)
ssh_pwauth: false
disable_root: true
EOF
printf 'instance-id: hadramout-reboot-lab\nlocal-hostname: hadramout-reboot-lab\n' >meta-data
cloud-localds seed.img user-data meta-data
# Hosted CI only: grant this runner identity access to KVM, never chmod 666.
# Probe actual VM creation, not just file permissions; retain TCG fallback.
# CI-only experiment: serialize TCG translation to investigate intermittent Node SIGTRAP.
# Keep actual guest CPUs, all build commands, supervisor, and acceptance assertions.
accel=(-accel tcg,thread=single -cpu max)
accel_mode=tcg
vcpus=2
if [ -c /dev/kvm ];then
  if [ ! -r /dev/kvm ] || [ ! -w /dev/kvm ];then
    sudo -n setfacl -m "u:$(id -u):rw" /dev/kvm || echo 'KVM ACL unavailable; software emulation remains supported.'
  fi
  if python3 - <<'PY'
import os, fcntl
try:
    with open('/dev/kvm', 'r+b', buffering=0) as kvm:
        if fcntl.ioctl(kvm, 0xAE00, 0) != 12:
            raise RuntimeError('unexpected KVM API version')
        vm = fcntl.ioctl(kvm, 0xAE01, 0)
        os.close(vm)
except (OSError, RuntimeError):
    raise SystemExit(1)
PY
  then
    accel=(-accel kvm -cpu host)
    accel_mode=kvm
    cores=$(nproc)
    if [ "$cores" -ge 5 ];then vcpus=4
    elif [ "$cores" -ge 4 ];then vcpus=3
    fi
  fi
fi
launch_vm(){
  qemu-system-x86_64 "${accel[@]}" -m 6144 -smp "$vcpus" -display none -serial "file:$dir/serial.log" \
    -drive "file=$dir/guest.qcow2,if=virtio,format=qcow2" \
    -drive "file=$dir/seed.img,media=cdrom,readonly=on,format=raw" \
    -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:22227-:22 \
    -daemonize -pidfile "$dir/qemu.pid"
}
echo "VM accelerator_attempt=$accel_mode vcpus=$vcpus host_cpus=$(nproc)"
if ! launch_vm 2>"$dir/qemu-launch.log";then
  cat "$dir/qemu-launch.log" >&2
  # KVM_CREATE_VM alone does not prove QEMU can initialize KVM.
  # Only fall back on an explicit KVM initialization failure, before any boot.
  [ "$accel_mode" = kvm ] && grep -Ei 'failed to initialize kvm|could not access KVM kernel module' "$dir/qemu-launch.log" >/dev/null || exit 1
  [ ! -s "$dir/qemu.pid" ] && [ ! -s "$dir/serial.log" ] || exit 1
  echo 'KVM launch refused; falling back to TCG before guest boot.'
  rm -f "$dir/guest.qcow2" "$dir/qemu.pid" "$dir/serial.log"
  qemu-img create -f qcow2 -F qcow2 -b "$dir/$image" "$dir/guest.qcow2"
  qemu-img resize "$dir/guest.qcow2" 64G
  accel=(-accel tcg,thread=single -cpu max)
  accel_mode=tcg
  vcpus=2
  launch_vm
fi
[ -s "$dir/qemu.pid" ]
kill -0 "$(cat "$dir/qemu.pid")"
echo "VM accelerator=$accel_mode vcpus=$vcpus host_cpus=$(nproc)"
ssh_opts=(-o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=accept-new -o "UserKnownHostsFile=$dir/known_hosts" -o IdentitiesOnly=yes -i "$dir/ssh-key")
remote=laboperator@127.0.0.1
guest() { ssh "${ssh_opts[@]}" -p 22227 "$remote" "$@"; }
source "$tool/lab-guest-readiness.sh"
wait_boot() { wait_guest_ready "$1"; }
first=$(wait_boot "")
echo "TIMING initial_boot_seconds=$SECONDS"
wait_cloud_init_ready
guest 'sudo apt-get update && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y git'
# Transfer only the reviewed fixture and exact production helpers, no credentials.
tar -C "$tool" -cf fixture.tar debian-vm-full-worker-guest.sh lab-approval-verifier.mjs lab-bootstrap-approval.cjs lab-build-diagnostics.sh lab-pnpm-wrapper.sh debian-vm-panel-update-guest.sh lab-panel-approval.cjs lab-panel-client.mjs business-data-fixture.sh host-readiness.sh db-backup-verify.sh copy-install-config.sh check-install-tree.sh check-origin.sh debian-vm-service-guest.sh debian-vm-reboot-guest.sh worker.sh http-health.sh verify-recovery.sh swap-dirs.sh request.sh hadramout-update.service hadramout-update-recover.service hadramout-update-verify@.service hadramout-update-failure-recover.service failure-recover.sh
scp "${ssh_opts[@]}" -P 22227 fixture.tar "$remote:fixture.tar"
guest 'sudo mkdir -m 700 /opt/hadramout-reboot-fixture && sudo tar -xf fixture.tar -C /opt/hadramout-reboot-fixture && sudo touch /opt/hadramout-reboot-fixture/isolated-guest && rm fixture.tar'
run_guest() { guest "sudo bash /opt/hadramout-reboot-fixture/debian-vm-reboot-guest.sh $1"; }
run_guest setup
run_guest first
# Reboot only the VM. SSH disconnect is expected; require a changed kernel boot ID.
guest 'sudo systemctl reboot' || true
second=$(wait_boot "$first")
[ "$second" != "$first" ]
run_guest verify
run_guest both
guest 'sudo systemctl reboot' || true
third=$(wait_boot "$second")
[ "$third" != "$second" ] && [ "$third" != "$first" ]
run_guest verify
run_guest reject
echo "PASS: two actual Debian guest reboots ($first -> $second -> $third), real rollback unit restores old Git identity before consumer, journal blocks requests."
echo 'No real PM2/application/database, approved release or full panel update in this reboot test.'

# The earlier two reboots remain mandatory. In the same disposable guest,
# archive that intentionally rejected synthetic fixture before real runtime setup.
repo=$(git -C "$tool" rev-parse --show-toplevel)
candidate=$(git -C "$repo" rev-parse HEAD)
[[ "$candidate" =~ ^[a-f0-9]{40}$ ]]
git -C "$repo" bundle create "$dir/source.bundle" HEAD
git -C "$repo" bundle verify "$dir/source.bundle"
scp "${ssh_opts[@]}" -P 22227 "$dir/source.bundle" "$remote:source.bundle"
service_guest() { guest "sudo bash /opt/hadramout-reboot-fixture/debian-vm-service-guest.sh $1"; }
phase_start=$SECONDS
echo "CHECK: runtime setup scenario=$upgrade_scenario accelerator=$accel_mode"
if [ "$upgrade_scenario" = current-host ];then service_guest setup-current;else service_guest setup;fi
guest 'sudo bash /opt/hadramout-reboot-fixture/business-data-fixture.sh seed'
echo "TIMING runtime_setup_seconds=$((SECONDS-phase_start))"
service_guest arm
guest 'sudo systemctl reboot' || true
fourth=$(wait_boot "$third")
[ "$fourth" != "$third" ]
service_guest verify
guest 'sudo bash /opt/hadramout-reboot-fixture/business-data-fixture.sh verify'
echo "TIMING recovered_runtime_total_seconds=$SECONDS"
echo "PASS: actual app/service recovery after third Debian VM reboot ($fourth)."

# Exact real main commits, no production release or approval publication.
phase_start=$SECONDS
echo "CHECK: bootstrap scenario=$upgrade_scenario accelerator=$accel_mode"
guest "sudo bash /opt/hadramout-reboot-fixture/debian-vm-full-worker-guest.sh $upgrade_scenario"
guest 'sudo bash /opt/hadramout-reboot-fixture/business-data-fixture.sh verify'
echo "TIMING full_worker_seconds=$((SECONDS-phase_start)) total_seconds=$SECONDS"

phase_start=$SECONDS
echo "CHECK: panel update scenario=$upgrade_scenario accelerator=$accel_mode"
guest "sudo bash /opt/hadramout-reboot-fixture/debian-vm-panel-update-guest.sh $upgrade_scenario"
guest 'sudo bash /opt/hadramout-reboot-fixture/business-data-fixture.sh verify'
echo "TIMING subsequent_panel_update_seconds=$((SECONDS-phase_start)) total_seconds=$SECONDS"

# Export only non-sensitive exact source identity, after every VM assertion.
# Not an approval manifest. Final job waits for the other seven CI jobs.
[ -n "${RUNNER_TEMP:-}" ] && [ -d "$RUNNER_TEMP" ]
evidence="$RUNNER_TEMP/hadramout-vm-evidence.json"
guest 'sudo cat /var/lib/hadramout-update/private/release-candidate-evidence.json' >"$evidence"
node -e 'const v=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"));if(v.format!=="hadramout-vm-evidence-v1"||v.productionApproved!==false||v.approvalTransport!=="fixture"||!/^[a-f0-9]{40}$/.test(v.testedCommit)||!/^[a-f0-9]{40}$/.test(v.tree)||!/^[a-f0-9]{64}$/.test(v.archiveSha256))process.exit(1)' "$evidence"
echo 'PASS: exported non-approval VM evidence after all data checks.'
