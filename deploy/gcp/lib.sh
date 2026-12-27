# shellcheck shell=bash
# shellcheck disable=SC2034  # The variables are used by the scripts that source this file.
# Shared by the scripts in this folder. Everything they create is called opsnav-*.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ -f settings.env ] || die "deploy/gcp/settings.env is missing. Copy settings.example.env and fill it in."
# shellcheck source=/dev/null
source <(tr -d '\r' < settings.env)
for name in PROJECT_ID REGION ZONE DOMAIN MEMBERS MANAGED_URL MANAGED_ENV_ID MANAGED_NAME MANAGED_ALIAS MACHINE_TYPE; do
  [ -n "${!name:-}" ] || die "$name is empty in settings.env"
done
[[ "$MANAGED_URL" =~ ^https://[^/]+/?$ ]] || die "MANAGED_URL must be https://{cluster} without a path"
MANAGED_URL="${MANAGED_URL%/}"

# For these scripts only: the gcloud configuration of the caller is not changed.
export CLOUDSDK_CORE_PROJECT="$PROJECT_ID" CLOUDSDK_CORE_DISABLE_PROMPTS=1
# Git Bash would turn this argument into a Windows path.
export MSYS2_ARG_CONV_EXCL="--request-path="

# On Windows gcloud ends its lines with CR LF.
gcloud() { command gcloud "$@" | tr -d '\r'; }

REPO="$REGION-docker.pkg.dev/$PROJECT_ID/opsnav"
VM_ACCOUNT="opsnav-vm@$PROJECT_ID.iam.gserviceaccount.com"
SECRETS=(opsnav-anthropic-key opsnav-dt-api-token opsnav-dt-mcp-token)
APIS=(compute.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com iap.googleapis.com iam.googleapis.com)

# ensure <what> <describe command> -- <create command>: creates it only if it is not there.
ensure() {
  local what="$1"; shift
  local look=()
  while [ "$1" != "--" ]; do look+=("$1"); shift; done
  shift
  if "${look[@]}" >/dev/null 2>&1; then echo "exists   $what"; else echo "creating $what"; "$@"; fi
}
