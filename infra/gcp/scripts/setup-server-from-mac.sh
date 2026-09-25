#!/usr/bin/env bash
export FLUMEN_CLOUD_PROVIDER=gcp
exec "$(cd "$(dirname "$0")" && pwd)/../../cloud/setup-server-from-mac.sh"
