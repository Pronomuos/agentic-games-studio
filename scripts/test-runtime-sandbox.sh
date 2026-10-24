#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
pnpm --filter @flumen/runtime-agent build
CONTEXT="$(mktemp -d)"
trap 'rm -rf "$CONTEXT"' EXIT
# An offline archive must include the official checksum file alongside it.
if [[ -n "${RUNTIME_GVISOR_ARCHIVE:-}" ]]; then
  cp "$RUNTIME_GVISOR_ARCHIVE" "$CONTEXT/gvisor.tar.bz2"
  cp "$RUNTIME_GVISOR_ARCHIVE.sha512" "$CONTEXT/gvisor.tar.bz2.sha512"
else
  arch="$(docker info --format '{{.Architecture}}')"
  case "$arch" in arm64|aarch64) arch=aarch64 ;; amd64|x86_64) arch=x86_64 ;; *) echo "Unsupported architecture: $arch" >&2; exit 1 ;; esac
  for file in gvisor.tar.bz2 gvisor.tar.bz2.sha512; do
    curl --connect-timeout 15 --max-time 300 --retry 2 -fsSL "https://storage.googleapis.com/gvisor/releases/release/latest/$arch/$file" -o "$CONTEXT/$file"
  done
fi
cp -R apps/runtime-agent/dist "$CONTEXT/dist"
printf '%s\n' '{"type":"module"}' > "$CONTEXT/package.json"
cp infra/runtime/network-policy.sh tests/runtime-sandbox.smoke.mjs "$CONTEXT/"
cp infra/runtime/smoke-dind.Dockerfile "$CONTEXT/Dockerfile"
cat > "$CONTEXT/run.sh" <<'RUN'
#!/bin/sh
set -eu
dockerd-entrypoint.sh dockerd --host=unix:///var/run/docker.sock --storage-driver=vfs >/tmp/dockerd.log 2>&1 &
for attempt in $(seq 1 60); do
  if docker info >/dev/null 2>&1; then break; fi
  sleep 1
done
docker info >/dev/null || { cat /tmp/dockerd.log; exit 1; }
# Network policy is POSIX-shell compatible.
sh /test/network-policy.sh
docker pull node:24-bookworm-slim
node /test/runtime-sandbox.smoke.mjs
RUN
docker build -t flumen-runtime-sandbox-test "$CONTEXT"
docker run --rm --privileged --name flumen-runtime-sandbox-test flumen-runtime-sandbox-test
