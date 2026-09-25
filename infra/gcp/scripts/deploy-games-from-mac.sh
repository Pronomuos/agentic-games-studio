#!/usr/bin/env bash
export FLUMEN_CLOUD_PROVIDER=gcp
exec "$(cd "$(dirname "$0")" && pwd)/../../cloud/deploy-games-from-mac.sh"
