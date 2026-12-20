#!/usr/bin/env bash
# Deploys the Bigtable receiver as a Cloud Run function (2nd gen).
#
#   GCP_PROJECT=my-project ./deploy.sh
#
# Optional: REGION (default northamerica-northeast1), BIGTABLE_INSTANCE
# (default schemavaults-logs), BIGTABLE_TABLE (default log_rollups),
# FUNCTION_NAME (default log-rollup-receiver), SECRET_NAME (default
# log-rollup-sync-secret). Run setup.sh first. Prints the URL to put in
# the auth server's log_rollup_sync_url setting.
set -euo pipefail

: "${GCP_PROJECT:?Set GCP_PROJECT}"
REGION="${REGION:-northamerica-northeast1}"
BIGTABLE_INSTANCE="${BIGTABLE_INSTANCE:-schemavaults-logs}"
BIGTABLE_TABLE="${BIGTABLE_TABLE:-log_rollups}"
FUNCTION_NAME="${FUNCTION_NAME:-log-rollup-receiver}"
SECRET_NAME="${SECRET_NAME:-log-rollup-sync-secret}"
SERVICE_ACCOUNT="log-rollup-receiver@${GCP_PROJECT}.iam.gserviceaccount.com"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT

# The function's source: this folder's package.json at the root, plus the shared receiver code.
cp "$here/package.json" "$stage/package.json"
mkdir -p "$stage/gcp-bigtable" "$stage/shared"
cp "$here/index.mjs" "$here/bigtable-rows.mjs" "$stage/gcp-bigtable/"
cp "$here/../shared/rollup-receiver.mjs" "$stage/shared/"

gcloud functions deploy "$FUNCTION_NAME" \
  --project="$GCP_PROJECT" \
  --gen2 \
  --region="$REGION" \
  --runtime=nodejs22 \
  --source="$stage" \
  --entry-point=receiveLogRollup \
  --trigger-http \
  --allow-unauthenticated \
  --service-account="$SERVICE_ACCOUNT" \
  --memory=256Mi \
  --timeout=60s \
  --max-instances=2 \
  --set-env-vars="BIGTABLE_INSTANCE=${BIGTABLE_INSTANCE},BIGTABLE_TABLE=${BIGTABLE_TABLE}" \
  --set-secrets="SYNC_SECRET=${SECRET_NAME}:latest"

gcloud functions describe "$FUNCTION_NAME" --project="$GCP_PROJECT" --region="$REGION" --gen2 --format='value(serviceConfig.uri)'
