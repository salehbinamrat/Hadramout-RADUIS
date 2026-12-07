#!/bin/bash
# CI-only: boot a disposable Debian guest; never reboot the GitHub host.
set -Eeuo pipefail
umask 077
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] && [ "$(id -u)" != 0 ] || exit 2
tool=$(cd "$(dirname "$0")" && pwd -P)
dir=$(mktemp -d)
cleanup() {
  if [ -s "$dir/qemu.pid" ];then kill "$(cat "$dir/qemu.pid")" 2>/dev/null || true;fi
  rm -rf -- "$dir"
}
trap cleanup EXIT
trap 'echo "VM fixture failed at line $LINENO" >&2; if [ -f "$dir/serial.log" ];then tail -n 80 "$dir/serial.log" >&2;fi' ERR
cd "$dir"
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
qemu-img resize "$dir/guest.qcow2" 48G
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
accel=(-accel tcg,thread=multi -cpu max)
if [ -r /dev/kvm ] && [ -w /dev/kvm ];then accel=(-accel kvm -cpu host);fi
qemu-system-x86_64 "${accel[@]}" -m 6144 -smp 2 -display none -serial "file:$dir/serial.log" \
  -drive "file=$dir/guest.qcow2,if=virtio,format=qcow2" \
  -drive "file=$dir/seed.img,media=cdrom,readonly=on,format=raw" \
  -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:22227-:22 \
  -daemonize -pidfile "$dir/qemu.pid"
ssh_opts=(-o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=accept-new -o "UserKnownHostsFile=$dir/known_hosts" -o IdentitiesOnly=yes -i "$dir/ssh-key")
remote=laboperator@127.0.0.1
guest() { ssh "${ssh_opts[@]}" -p 22227 "$remote" "$@"; }
wait_boot() {
  local previous=$1 id
  for _ in $(seq 1 180);do
    id=$(guest 'cat /proc/sys/kernel/random/boot_id' 2>/dev/null) || id=
    if [[ "$id" =~ ^[a-f0-9-]{36}$ && "$id" != "$previous" ]];then printf '%s\n' "$id";return 0;fi
    sleep 2
  done
  return 1
}
first=$(wait_boot "")
guest 'sudo cloud-init status --wait && sudo apt-get update && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y git'
# Transfer only the reviewed fixture and exact production helpers, no credentials.
tar -C "$tool" -cf fixture.tar debian-vm-full-worker-guest.sh lab-approval-verifier.mjs db-backup-verify.sh copy-install-config.sh check-install-tree.sh check-origin.sh debian-vm-service-guest.sh debian-vm-reboot-guest.sh worker.sh http-health.sh verify-recovery.sh swap-dirs.sh request.sh hadramout-update.service hadramout-update-recover.service hadramout-update-verify@.service hadramout-update-failure-recover.service failure-recover.sh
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
service_guest setup
service_guest arm
guest 'sudo systemctl reboot' || true
fourth=$(wait_boot "$third")
[ "$fourth" != "$third" ]
service_guest verify
echo "PASS: actual app/service recovery after third Debian VM reboot ($fourth)."

# Exact real main commits, no production release or approval publication.
guest 'sudo bash /opt/hadramout-reboot-fixture/debian-vm-full-worker-guest.sh'
