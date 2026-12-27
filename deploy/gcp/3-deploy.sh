#!/usr/bin/env bash
# Builds the version in package.json, pushes it and puts it on the VM. Also the way to update:
# raise the version first. The app is away for a few minutes while the VM restarts.
source "$(dirname "$0")/lib.sh"
ROOT=../..

version="$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' "$ROOT/package.json" | head -1)"
[ -n "$version" ] || die "No version in package.json"
image="$REPO/app:$version"
[ -z "$(git -C "$ROOT" status --porcelain)" ] || die "There are uncommitted changes: commit them first, so that version $version says what runs."

if gcloud artifacts docker images describe "$image" >/dev/null 2>&1; then
  [ "${1:-}" = "--again" ] || die "Version $version is in the repository already. Raise the version in package.json, or use --again to put this one (back) on the VM."
  say "Using the image of version $version that is there"
else
  say "Building version $version"
  docker build --platform linux/amd64 -t "$image" "$ROOT"
  gcloud auth print-access-token | docker login -u oauth2accesstoken --password-stdin "https://$REGION-docker.pkg.dev"
  docker push "$image" || { docker logout "https://$REGION-docker.pkg.dev"; die "The push failed."; }
  docker logout "https://$REGION-docker.pkg.dev"
fi

say "Access of the VM"
refused=0
for resource in "${SECRETS[@]/#/secret:}" repository:opsnav; do
  state=0; has_grant "${resource%%:*}" "${resource#*:}" "serviceAccount:$VM_ACCOUNT" || state=$?
  case $state in 0) echo "granted      ${resource#*:}" ;; 1) echo "NOT GRANTED  ${resource#*:}"; refused=1 ;; *) echo "not readable ${resource#*:} (going on)" ;; esac
done
[ "$refused" = 0 ] || die "An administrator still has to run the commands in deploy/gcp/.generated/for-admin.sh (2-setup.sh writes them)."

say "Configuration"
number="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
backend="$(gcloud compute backend-services describe opsnav-backend --global --format='value(id)')"
[ -n "$number" ] && [ -n "$backend" ] || die "Run 2-setup.sh first."
# Never without a sign-in in front: the app itself trusts only what IAP signed for this backend.
[ "$(gcloud compute backend-services describe opsnav-backend --global --format='value(iap.enabled)')" = "True" ] || die "IAP is off on opsnav-backend. Run 2-setup.sh."
mkdir -p .generated
cat > .generated/app.yaml <<YAML
server:
  bindHost: 0.0.0.0
  port: 8080
auth:
  mode: iap
  iapAudience: /projects/$number/global/backendServices/$backend
managed:
  name: "$MANAGED_NAME"
  apiBase: $MANAGED_URL/e/$MANAGED_ENV_ID
  uiBase: ${MANAGED_UI_URL:-$MANAGED_URL}/e/$MANAGED_ENV_ID
YAML
cat > .generated/dt-config.yaml <<YAML
- apiEndpointUrl: $MANAGED_URL/
  environmentId: $MANAGED_ENV_ID
  alias: $MANAGED_ALIAS
  apiToken: \${DT_MCP_TOKEN}
YAML
tr -d '\r' < startup.sh > .generated/startup.sh
files="startup-script=.generated/startup.sh,opsnav-app-yaml=.generated/app.yaml,opsnav-dt-config=.generated/dt-config.yaml"

if gcloud compute instances describe opsnav-vm --zone="$ZONE" >/dev/null 2>&1; then
  say "Restarting the VM with version $version"
  gcloud compute instances add-metadata opsnav-vm --zone="$ZONE" --metadata="opsnav-image=$image" --metadata-from-file="$files"
  gcloud compute instances stop opsnav-vm --zone="$ZONE"
  gcloud compute instances start opsnav-vm --zone="$ZONE"
else
  say "Creating the VM"
  gcloud compute instances create opsnav-vm --zone="$ZONE" --machine-type="$MACHINE_TYPE" --image-family=debian-12 --image-project=debian-cloud \
    --boot-disk-size=20GB --boot-disk-type=pd-balanced --subnet=opsnav-subnet --no-address --tags=opsnav --service-account="$VM_ACCOUNT" --scopes=cloud-platform \
    --shielded-secure-boot --shielded-vtpm --shielded-integrity-monitoring \
    --disk=name=opsnav-data,device-name=opsnav-data,mode=rw,boot=no,auto-delete=no --metadata="opsnav-image=$image" --metadata-from-file="$files"
fi
gcloud compute instance-groups unmanaged list-instances opsnav-group --zone="$ZONE" --format='value(instance)' | grep -q 'opsnav-vm$' || \
  gcloud compute instance-groups unmanaged add-instances opsnav-group --zone="$ZONE" --instances=opsnav-vm

say "Waiting for the app (the first start takes about 5 minutes)"
for _ in $(seq 60); do
  if gcloud compute backend-services get-health opsnav-backend --global 2>/dev/null | grep -q 'healthState: HEALTHY'; then
    say "Version $version runs: https://$DOMAIN"
    echo "Certificate: $(gcloud compute ssl-certificates describe opsnav-cert --global --format='value(managed.status)') (ACTIVE can take an hour or more after the DNS record is there)"
    exit 0
  fi
  sleep 10
done
gcloud compute instances get-serial-port-output opsnav-vm --zone="$ZONE" 2>/dev/null | grep 'opsnav:' | tail -40 || true
die "The app did not answer within 10 minutes. The lines above are from its start."
