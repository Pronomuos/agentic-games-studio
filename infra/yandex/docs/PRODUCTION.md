# Production runbook

## First deployment

1. Install `yc`, Docker, Ansible and configure a Yandex Cloud profile.
2. Generate the dedicated SSH key, create the folder and write Terraform vars:
   `infra/yandex/scripts/bootstrap-new-cloud.sh`.
3. Create the VM:
   `infra/yandex/scripts/terraform.sh init -reconfigure` and
   `infra/yandex/scripts/terraform.sh apply`.
4. Point the API and app DNS A records to:
   `infra/yandex/scripts/terraform.sh output -raw games_external_ip`.
5. Copy `infra/env.server.example` to `.env`, replace every placeholder and
   run `node scripts/preflight-production.mjs`.
6. Bootstrap and deploy with `pnpm setup:vm`.
7. Register the webhook with `pnpm telegram:webhook`.

The SSH key remains in `infra/yandex/.ssh/flumen_games`. Never copy its private
part to chat, source control or the VM.

## Updates and diagnostics

- Deploy: `pnpm run deploy`
- Deploy and refresh webhook: `RUN_WEBHOOK=1 pnpm run deploy`
- SSH: `ssh -i infra/yandex/.ssh/flumen_games yauser@$(infra/yandex/scripts/terraform.sh output -raw games_external_ip)`
- Status: `docker compose --env-file .env -f infra/docker-compose.prod.yml ps`
- Logs: `docker compose --env-file .env -f infra/docker-compose.prod.yml logs -f`

## Backup and restore

- Backup: `pnpm backup:server`
- Restore: `pnpm restore:server -- backups/<timestamp>`

Restore stops API and worker while replacing Postgres and the local releases
volume. R2 objects are managed by R2 retention/versioning and are not copied by
the local backup.

## Rollback

Keep the previous source release on the VM or redeploy its archived revision,
then run `bash scripts/deploy-server.sh`. Database migrations are forward-only;
restore the matching backup before rolling back across a schema change.
