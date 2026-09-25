#!/usr/bin/env bash
# Bootstrap GCP for elvorresh12@gmail.com (existing project flumen-506007 by default).
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"

ACCOUNT="${GCP_ACCOUNT:-elvorresh12@gmail.com}"
PROJECT_ID="${GCP_PROJECT_ID:-flumen-506007}"
CREATE_PROJECT="${GCP_CREATE_PROJECT:-0}"

echo "Using Google account: $ACCOUNT"
echo "Using GCP project: $PROJECT_ID"
gcloud config set account "$ACCOUNT"

if [[ "$CREATE_PROJECT" == "1" ]]; then
  if gcloud projects describe "$PROJECT_ID" >/dev/null 2>&1; then
    echo "Project already exists: $PROJECT_ID"
  else
    echo "Creating project ${PROJECT_ID}..."
    gcloud projects create "$PROJECT_ID" --name="Flumen Games"
  fi
else
  if ! gcloud projects describe "$PROJECT_ID" >/dev/null 2>&1; then
    echo "Project $PROJECT_ID not found. Set GCP_PROJECT_ID or GCP_CREATE_PROJECT=1." >&2
    exit 1
  fi
  echo "Using existing project: $PROJECT_ID"
fi

gcloud config set project "$PROJECT_ID"

BILLING_ENABLED="$(gcloud billing projects describe "$PROJECT_ID" --format='value(billingEnabled)' 2>/dev/null || true)"
if [[ "$BILLING_ENABLED" != "True" ]]; then
  echo ""
  echo "Link billing for $PROJECT_ID (required for Compute Engine):"
  echo "  https://console.cloud.google.com/billing/linkedaccount?project=$PROJECT_ID"
  echo "Press Enter after billing is linked..."
  read -r _
else
  echo "Billing enabled for $PROJECT_ID"
fi

gcloud auth application-default login
gcloud auth application-default set-quota-project "$PROJECT_ID"
gcloud services enable compute.googleapis.com

GCP_PROJECT_ID="$PROJECT_ID" bash "$(dirname "$0")/bootstrap-new-project.sh"

echo ""
echo "Project ready: $PROJECT_ID"
echo "  infra/gcp/scripts/terraform.sh apply -auto-approve"
