#!/usr/bin/env bash
# Creates what the app runs in: its own network, disk, secrets, image repository, load balancer and IAP.
# Safe to run again: what exists is left as it is. Touches nothing that is not called opsnav-*.
source "$(dirname "$0")/lib.sh"

echo "This creates billable resources called opsnav-* in the project $PROJECT_ID."
read -rp "Type the project id to go on: " answer
[ "$answer" = "$PROJECT_ID" ] || die "Stopped. Nothing was created."

# Giving another account access needs a permission that an Editor of the project does not have. What cannot
# be granted here is collected for an administrator, each on one opsnav-* resource only.
FOR_ADMIN=.generated/for-admin.sh
mkdir -p .generated
rm -f "$FOR_ADMIN"
grant() {
  local kind="$1" name="$2" member="$3"; shift 3
  if has_grant "$kind" "$name" "$member"; then echo "granted  $name to $member"; return; fi
  if gcloud "$@" --member="$member" --format=none 2>/dev/null; then echo "granting $name to $member"; return; fi
  echo "FOR ADMIN: $name to $member"
  { printf 'gcloud'; printf ' %q' "$@" "--member=$member" "--project=$PROJECT_ID"; echo; } >> "$FOR_ADMIN"
}

say "Network of its own"
ensure "network opsnav-net" gcloud compute networks describe opsnav-net -- gcloud compute networks create opsnav-net --subnet-mode=custom
ensure "subnet opsnav-subnet" gcloud compute networks subnets describe opsnav-subnet --region="$REGION" -- \
  gcloud compute networks subnets create opsnav-subnet --network=opsnav-net --region="$REGION" --range=10.90.0.0/28
# The VM has no external IP. It goes out through one fixed address, which a Managed cluster can allow.
ensure "address opsnav-nat-ip" gcloud compute addresses describe opsnav-nat-ip --region="$REGION" -- gcloud compute addresses create opsnav-nat-ip --region="$REGION"
ensure "router opsnav-router" gcloud compute routers describe opsnav-router --region="$REGION" -- gcloud compute routers create opsnav-router --network=opsnav-net --region="$REGION"
ensure "NAT opsnav-nat" gcloud compute routers nats describe opsnav-nat --router=opsnav-router --region="$REGION" -- \
  gcloud compute routers nats create opsnav-nat --router=opsnav-router --region="$REGION" --nat-custom-subnet-ip-ranges=opsnav-subnet --nat-external-ip-pool=opsnav-nat-ip
# The only way in: Google's load balancers. No SSH rule; a new network lets nothing else in.
ensure "firewall rule opsnav-allow-lb" gcloud compute firewall-rules describe opsnav-allow-lb -- \
  gcloud compute firewall-rules create opsnav-allow-lb --network=opsnav-net --direction=INGRESS --action=ALLOW --rules=tcp:8080 \
  --source-ranges=35.191.0.0/16,130.211.0.0/22 --target-tags=opsnav

say "Service account of the VM"
ensure "service account opsnav-vm" gcloud iam service-accounts describe "$VM_ACCOUNT" -- gcloud iam service-accounts create opsnav-vm --display-name="Ops Navigator VM"

say "Secrets (typed or pasted, not shown)"
for secret in "${SECRETS[@]}"; do
  ensure "secret $secret" gcloud secrets describe "$secret" -- gcloud secrets create "$secret" --replication-policy=automatic
  if [ -z "$(gcloud secrets versions list "$secret" --filter='state=ENABLED' --limit=1 --format='value(name)')" ]; then
    read -rsp "Value of $secret: " value; echo
    value="${value//[$'\r\n\t ']/}"
    [ -n "$value" ] || die "No value given for $secret. Run this script again."
    printf '%s' "$value" | gcloud secrets versions add "$secret" --data-file=-
    unset value
  fi
  # On this secret only, not on the project.
  grant secret "$secret" "serviceAccount:$VM_ACCOUNT" secrets add-iam-policy-binding "$secret" --role=roles/secretmanager.secretAccessor
done

say "Image repository"
ensure "repository opsnav" gcloud artifacts repositories describe opsnav --location="$REGION" -- gcloud artifacts repositories create opsnav --location="$REGION" --repository-format=docker
grant repository opsnav "serviceAccount:$VM_ACCOUNT" artifacts repositories add-iam-policy-binding opsnav --location="$REGION" --role=roles/artifactregistry.reader

say "Data disk with a daily snapshot, kept 14 days"
ensure "disk opsnav-data" gcloud compute disks describe opsnav-data --zone="$ZONE" -- gcloud compute disks create opsnav-data --zone="$ZONE" --size=10GB --type=pd-balanced
ensure "snapshot schedule opsnav-daily" gcloud compute resource-policies describe opsnav-daily --region="$REGION" -- \
  gcloud compute resource-policies create snapshot-schedule opsnav-daily --region="$REGION" --daily-schedule --start-time=18:00 --max-retention-days=14
[ -n "$(gcloud compute disks describe opsnav-data --zone="$ZONE" --format='value(resourcePolicies)')" ] || \
  gcloud compute disks add-resource-policies opsnav-data --zone="$ZONE" --resource-policies=opsnav-daily

say "Load balancer"
ensure "instance group opsnav-group" gcloud compute instance-groups unmanaged describe opsnav-group --zone="$ZONE" -- gcloud compute instance-groups unmanaged create opsnav-group --zone="$ZONE"
gcloud compute instance-groups unmanaged set-named-ports opsnav-group --zone="$ZONE" --named-ports=http:8080
ensure "health check opsnav-health" gcloud compute health-checks describe opsnav-health --global -- \
  gcloud compute health-checks create http opsnav-health --global --port=8080 --request-path=/api/health/live
# An analysis streams for up to several minutes: the usual 30 seconds would cut it.
ensure "backend service opsnav-backend" gcloud compute backend-services describe opsnav-backend --global -- \
  gcloud compute backend-services create opsnav-backend --global --load-balancing-scheme=EXTERNAL_MANAGED --protocol=HTTP --port-name=http \
  --health-checks=opsnav-health --global-health-checks --timeout=900
# IAP goes on before anything can reach the app.
gcloud compute backend-services update opsnav-backend --global --iap=enabled
[ -n "$(gcloud compute backend-services describe opsnav-backend --global --format='value(backends)')" ] || \
  gcloud compute backend-services add-backend opsnav-backend --global --instance-group=opsnav-group --instance-group-zone="$ZONE"
for member in $MEMBERS; do
  grant app opsnav-backend "$member" iap web add-iam-policy-binding --resource-type=backend-services --service=opsnav-backend --role=roles/iap.httpsResourceAccessor
done
ensure "address opsnav-ip" gcloud compute addresses describe opsnav-ip --global -- gcloud compute addresses create opsnav-ip --global
ensure "certificate opsnav-cert" gcloud compute ssl-certificates describe opsnav-cert --global -- gcloud compute ssl-certificates create opsnav-cert --global --domains="$DOMAIN"
ensure "URL map opsnav-map" gcloud compute url-maps describe opsnav-map --global -- gcloud compute url-maps create opsnav-map --global --default-service=opsnav-backend
ensure "HTTPS proxy opsnav-proxy" gcloud compute target-https-proxies describe opsnav-proxy --global -- \
  gcloud compute target-https-proxies create opsnav-proxy --global --url-map=opsnav-map --ssl-certificates=opsnav-cert
ensure "forwarding rule opsnav-https" gcloud compute forwarding-rules describe opsnav-https --global -- \
  gcloud compute forwarding-rules create opsnav-https --global --load-balancing-scheme=EXTERNAL_MANAGED --address=opsnav-ip --target-https-proxy=opsnav-proxy --ports=443

say "Done"
echo "1. Add this DNS record:  $DOMAIN  A  $(gcloud compute addresses describe opsnav-ip --global --format='value(address)')"
echo "2. If the Managed cluster only lets known addresses in, allow:  $(gcloud compute addresses describe opsnav-nat-ip --region="$REGION" --format='value(address)')"
if [ -f "$FOR_ADMIN" ]; then
  echo "3. Ask an administrator of $PROJECT_ID to run these commands. Without them the VM cannot start the app and nobody can open it:"
  echo; cat "$FOR_ADMIN"; echo
  echo "4. After that: 3-deploy.sh"
else
  echo "3. Next: 3-deploy.sh"
fi
