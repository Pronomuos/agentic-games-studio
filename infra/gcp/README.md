# Google Cloud — Flumen Games

Production VM with a **reserved regional static IP** (`google_compute_address`). DNS A records can stay fixed across VM recreate; confirm with `terraform output games_external_ip`.

## Account `elvorresh12@gmail.com`

Project `flumen-496711` is not accessible for this user. Create **your own** project:

```bash
cd /path/to/flumen-games
bash infra/gcp/scripts/bootstrap-elvorresh-account.sh
infra/gcp/scripts/terraform.sh apply -auto-approve
```

Or manually set `GCP_PROJECT_ID=my-project-id` before `bootstrap-new-project.sh`.

## IAM

Your Google account needs **Editor** (or Owner) on the project, plus:

```bash
gcloud config set project YOUR_PROJECT_ID
gcloud auth application-default set-quota-project YOUR_PROJECT_ID
gcloud services enable compute.googleapis.com
```

403 on `terraform apply` → add **Editor** in [IAM](https://console.cloud.google.com/iam-admin/iam) for your user on that project.

Firewall rules are not created by Terraform; the VM uses the **default VPC** rules (`default-allow-ssh`, `-http`, `-https`).

## Quick start

```bash
gcloud auth application-default login
gcloud config set project YOUR_PROJECT_ID

infra/gcp/scripts/bootstrap-new-project.sh
infra/gcp/scripts/terraform.sh init
infra/gcp/scripts/terraform.sh apply

pnpm preflight:server
pnpm setup:vm
```

Deploy updates:

```bash
pnpm run deploy
```

Destroy:

```bash
pnpm run destroy:vm
```

Default region: `europe-west1` (often better reachability to Telegram than RU clouds).
