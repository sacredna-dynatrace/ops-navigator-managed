#!/usr/bin/env bash
# Runs on the VM as root at every start: mounts the data disk, fetches the secrets, runs the image that
# the VM's metadata names. What it prints is on the serial console, with "opsnav:" in front.
set -euo pipefail
exec > >(sed -u 's/^/opsnav: /') 2>&1
trap 'echo "FAILED in line $LINENO"' ERR
export HOME=/root DEBIAN_FRONTEND=noninteractive
meta() { curl -sSf -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/$1"; }
image="$(meta instance/attributes/opsnav-image)"
echo "starting $image"

disk=/dev/disk/by-id/google-opsnav-data
[ -b "$disk" ] || { echo "the data disk is not attached"; exit 1; }
# Format only a disk that is certainly empty: blkid answers 2 when it finds nothing at all.
found=0; blkid -p "$disk" >/dev/null 2>&1 || found=$?
if [ "$found" -eq 2 ]; then echo "formatting the empty data disk"; mkfs.ext4 -q "$disk"; fi
mkdir -p /mnt/opsnav-data
mountpoint -q /mnt/opsnav-data || mount "$disk" /mnt/opsnav-data
# The user "node" of the image.
chown 1000:1000 /mnt/opsnav-data

if ! command -v docker >/dev/null; then
  echo "installing docker"
  for attempt in 1 2 3 4 5; do if apt-get update -qq && apt-get install -y -qq docker.io >/dev/null; then break; fi; echo "attempt $attempt failed"; sleep 15; done
fi
command -v docker >/dev/null

mkdir -p /etc/opsnav
meta instance/attributes/opsnav-app-yaml > /etc/opsnav/app.yaml
meta instance/attributes/opsnav-dt-config > /etc/opsnav/dt-config.yaml
chmod 755 /etc/opsnav; chmod 644 /etc/opsnav/*.yaml

# /run is in memory.
install -d -m 700 /run/opsnav
export DOCKER_CONFIG=/run/opsnav
gcloud auth print-access-token --quiet | docker login -u oauth2accesstoken --password-stdin "https://${image%%/*}" >/dev/null 2>&1
docker pull -q "$image"
secret() { gcloud secrets versions access latest --secret="$1" --quiet; }
(umask 077
  anthropic="$(secret opsnav-anthropic-key)"; api="$(secret opsnav-dt-api-token)"; mcp="$(secret opsnav-dt-mcp-token)"
  printf 'ANTHROPIC_API_KEY=%s\nDT_API_TOKEN=%s\nDT_MCP_TOKEN=%s\n' "$anthropic" "$api" "$mcp" > /run/opsnav/env)

docker rm -f opsnav >/dev/null 2>&1 || true
docker run -d --name opsnav --restart=unless-stopped --env-file /run/opsnav/env -p 8080:8080 --stop-timeout 20 \
  --security-opt no-new-privileges --cap-drop ALL --log-opt max-size=20m --log-opt max-file=5 \
  -v /etc/opsnav:/app/config:ro -v /mnt/opsnav-data:/app/data "$image" >/dev/null
rm -f /run/opsnav/env /run/opsnav/config.json
docker image prune -af >/dev/null

for _ in $(seq 30); do
  if curl -sf -m 3 http://127.0.0.1:8080/api/health/live >/dev/null; then echo "the app answers"; exit 0; fi
  sleep 2
done
echo "the app does not answer; its last lines:"
docker logs --tail 30 opsnav || true
exit 1
