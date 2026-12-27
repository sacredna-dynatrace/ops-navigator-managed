#!/usr/bin/env bash
# Removes what 2-setup.sh and 3-deploy.sh created. The data disk (analyses, triage), its snapshots and the
# secrets stay unless --with-data is given.
source "$(dirname "$0")/lib.sh"
echo "This deletes the opsnav-* resources in $PROJECT_ID. The app will be gone."
[ "${1:-}" = "--with-data" ] && echo "WITH the data disk and the secrets: analyses and triage cannot be brought back."
read -rp "Type the project id to go on: " answer
[ "$answer" = "$PROJECT_ID" ] || die "Stopped. Nothing was deleted."
gone() { "$@" --quiet || echo "  (skipped)"; }
gone gcloud compute forwarding-rules delete opsnav-https --global
gone gcloud compute target-https-proxies delete opsnav-proxy --global
gone gcloud compute url-maps delete opsnav-map --global
gone gcloud compute ssl-certificates delete opsnav-cert --global
gone gcloud compute backend-services delete opsnav-backend --global
gone gcloud compute health-checks delete opsnav-health --global
gone gcloud compute addresses delete opsnav-ip --global
gone gcloud compute instance-groups unmanaged delete opsnav-group --zone="$ZONE"
gone gcloud compute instances delete opsnav-vm --zone="$ZONE"
gone gcloud compute routers delete opsnav-router --region="$REGION"
gone gcloud compute addresses delete opsnav-nat-ip --region="$REGION"
gone gcloud compute firewall-rules delete opsnav-allow-lb
gone gcloud compute networks subnets delete opsnav-subnet --region="$REGION"
gone gcloud compute networks delete opsnav-net
gone gcloud artifacts repositories delete opsnav --location="$REGION"
if [ "${1:-}" = "--with-data" ]; then
  gone gcloud compute disks delete opsnav-data --zone="$ZONE"
  gone gcloud compute resource-policies delete opsnav-daily --region="$REGION"
  for secret in "${SECRETS[@]}"; do gone gcloud secrets delete "$secret"; done
  gone gcloud iam service-accounts delete "$VM_ACCOUNT"
  echo "Snapshots of the disk, if any, are left: gcloud compute snapshots list --filter='sourceDisk~opsnav-data'"
fi
