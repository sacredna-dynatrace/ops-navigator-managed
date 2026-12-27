#!/usr/bin/env bash
# Checks what the deployment needs. Reads only: it changes nothing in the project.
source "$(dirname "$0")/lib.sh"
problems=0
bad() { echo "  MISSING  $*"; problems=$((problems + 1)); }
good() { echo "  ok       $*"; }

say "Sign-in"
account="$(gcloud config get-value account 2>/dev/null || true)"
[ -n "$account" ] && [ "$account" != "(unset)" ] || die "Run: gcloud auth login"
good "signed in as $account"
gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)' >/dev/null || die "Project $PROJECT_ID cannot be read with this account."
good "project $PROJECT_ID"
if gcloud projects get-ancestors "$PROJECT_ID" --format='value(type)' 2>/dev/null | grep -q organization; then good "the project belongs to an organization (IAP's own sign-in client needs that)"
else bad "cannot see an organization above the project: IAP's own sign-in client only lets in people of the project's organization"; fi

say "APIs"
enabled="$(gcloud services list --enabled --format='value(config.name)')"
for api in "${APIS[@]}"; do if grep -qx "$api" <<<"$enabled"; then good "$api"; else bad "$api - gcloud services enable $api --project=$PROJECT_ID"; fi; done

say "Permissions of $account"
wanted=(compute.networks.create compute.subnetworks.create compute.routers.create compute.firewalls.create compute.addresses.create
  compute.globalAddresses.create compute.disks.create compute.instances.create compute.instances.setMetadata compute.instances.setServiceAccount
  compute.instanceGroups.create compute.healthChecks.create compute.backendServices.create compute.backendServices.update
  compute.urlMaps.create compute.sslCertificates.create compute.targetHttpsProxies.create compute.globalForwardingRules.create
  compute.resourcePolicies.create iam.serviceAccounts.create iam.serviceAccounts.actAs secretmanager.secrets.create secretmanager.versions.add
  secretmanager.secrets.setIamPolicy artifactregistry.repositories.create artifactregistry.repositories.uploadArtifacts
  artifactregistry.repositories.setIamPolicy iap.webServices.setIamPolicy)
body="{\"permissions\":[$(printf '"%s",' "${wanted[@]}" | sed 's/,$//')]}"
# The token goes in through stdin, so it is on no command line.
granted="$(printf 'Authorization: Bearer %s' "$(gcloud auth print-access-token)" | curl -sS --fail-with-body -X POST -H @- -H 'Content-Type: application/json' -d "$body" \
  "https://cloudresourcemanager.googleapis.com/v1/projects/$PROJECT_ID:testIamPermissions")" || die "The permission test failed: $granted"
before=$problems admin=0
for permission in "${wanted[@]}"; do
  if grep -q "\"$permission\"" <<<"$granted"; then continue; fi
  # 2-setup.sh does without these: it writes the commands down for an administrator.
  case "$permission" in *.setIamPolicy) echo "  ADMIN    $permission"; admin=$((admin + 1)) ;; *) bad "$permission" ;; esac
done
[ "$problems" -gt "$before" ] || good "$((${#wanted[@]} - admin)) of ${#wanted[@]} permissions; $admin steps need an administrator, once"

say "Names (opsnav-*) that are taken already"
gcloud compute instances list --filter='name~^opsnav-' --format='value(name)' || true
gcloud compute networks list --filter='name~^opsnav-' --format='value(name)' || true
echo "  (nothing above this line: none)"

say "Address"
if command -v getent >/dev/null; then echo "  $DOMAIN points to: $(getent hosts "$DOMAIN" | awk '{print $1}' | paste -sd' ' || true)"; else echo "  Look up $DOMAIN after 2-setup.sh prints the IP it needs."; fi

say "Tools"
for tool in docker git curl; do if command -v "$tool" >/dev/null; then good "$tool"; else bad "$tool"; fi; done

if [ "$problems" -gt 0 ]; then die "$problems things are missing. Ask the project's administrator for them before 2-setup.sh."; fi
say "Everything is there. Next: 2-setup.sh"
