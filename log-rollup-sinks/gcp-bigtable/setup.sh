#!/usr/bin/env bash
# One-time setup for the Bigtable receiver: enables the APIs, creates the
# Bigtable instance (one node: this is what costs money, about US$0.65 an
# hour in us-central1 at the time of writing) and table, the receiver's
# service account with write access, and the shared secret.
#
#   GCP_PROJECT=my-project ./setup.sh
#
# Asks for the shared secret (the auth server's PRIVATE_LOG_ROLLUP_SYNC_SECRET)
# on standard input so it stays out of the shell history.
set -euo pipefail

: "${GCP_PROJECT:?Set GCP_PROJECT}"
REGION="${REGION:-northamerica-northeast1}"
ZONE="${ZONE:-${REGION}-a}"
BIGTABLE_INSTANCE="${BIGTABLE_INSTANCE:-schemavaults-logs}"
BIGTABLE_TABLE="${BIGTABLE_TABLE:-log_rollups}"
SECRET_NAME="${SECRET_NAME:-log-rollup-sync-secret}"
SERVICE_ACCOUNT_NAME="log-rollup-receiver"
SERVICE_ACCOUNT="${SERVICE_ACCOUNT_NAME}@${GCP_PROJECT}.iam.gserviceaccount.com"

gcloud services enable bigtable.googleapis.com bigtableadmin.googleapis.com cloudfunctions.googleapis.com \
  run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  --project="$GCP_PROJECT"

gcloud bigtable instances create "$BIGTABLE_INSTANCE" \
  --project="$GCP_PROJECT" \
  --display-name="SchemaVaults log rollups" \
  --cluster-config="id=${BIGTABLE_INSTANCE}-c1,zone=${ZONE},nodes=1" \
  --cluster-storage-type=ssd

gcloud bigtable instances tables create "$BIGTABLE_TABLE" \
  --project="$GCP_PROJECT" \
  --instance="$BIGTABLE_INSTANCE" \
  --column-families="r:maxversions=1" \
  --deletion-protection

gcloud iam service-accounts create "$SERVICE_ACCOUNT_NAME" \
  --project="$GCP_PROJECT" \
  --display-name="Log rollup receiver"

# Write access to the one table only.
gcloud bigtable instances tables add-iam-policy-binding "$BIGTABLE_TABLE" \
  --project="$GCP_PROJECT" \
  --instance="$BIGTABLE_INSTANCE" \
  --member="serviceAccount:${SERVICE_ACCOUNT}" \
  --role="roles/bigtable.user"

read -r -s -p "Shared secret (same as PRIVATE_LOG_ROLLUP_SYNC_SECRET, 32+ characters): " secret
echo
if [ "${#secret}" -lt 32 ]; then
  echo "The secret must be at least 32 characters" >&2
  exit 1
fi
printf '%s' "$secret" | gcloud secrets create "$SECRET_NAME" --project="$GCP_PROJECT" --data-file=-
gcloud secrets add-iam-policy-binding "$SECRET_NAME" \
  --project="$GCP_PROJECT" \
  --member="serviceAccount:${SERVICE_ACCOUNT}" \
  --role="roles/secretmanager.secretAccessor"

echo "Done. Now run: GCP_PROJECT=${GCP_PROJECT} ./deploy.sh"
