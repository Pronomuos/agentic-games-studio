#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl gnupg rsync python3 iptables iproute2 xz-utils bzip2
install -m 0755 -d /etc/apt/keyrings
curl --connect-timeout 15 --max-time 300 --retry 2 -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
printf '%s\n' "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
cd /tmp
curl --connect-timeout 15 --max-time 300 --retry 2 -fsSLO https://storage.googleapis.com/gvisor/releases/release/latest/x86_64/gvisor.tar.bz2
curl --connect-timeout 15 --max-time 300 --retry 2 -fsSLO https://storage.googleapis.com/gvisor/releases/release/latest/x86_64/gvisor.tar.bz2.sha512
sha512sum -c gvisor.tar.bz2.sha512
tar -xjf gvisor.tar.bz2 -C /usr/local/bin
python3 - <<'PYCONF'
import json
from pathlib import Path
path = Path('/etc/docker/daemon.json')
config = json.loads(path.read_text()) if path.exists() else {}
config.setdefault('runtimes', {})['runsc'] = {'path': '/usr/local/bin/runsc'}
config['log-driver'] = 'json-file'
config['log-opts'] = {'max-size': '10m', 'max-file': '2'}
path.write_text(json.dumps(config))
PYCONF
systemctl restart docker
curl --connect-timeout 15 --max-time 300 --retry 2 -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt -o SHASUMS256.txt
node_file="$(awk '/ node-v24\.[0-9]+\.[0-9]+-linux-x64.tar.xz$/ { print $2; exit }' SHASUMS256.txt)"
test -n "$node_file"
curl --connect-timeout 15 --max-time 300 --retry 2 -fsSLO "https://nodejs.org/dist/latest-v24.x/$node_file"
awk -v name="$node_file" '$2 == name' SHASUMS256.txt | sha256sum -c -
tar -xJf "$node_file" --strip-components=1 -C /usr/local
# Debian 12's system Python may lack the safe tar extraction filter.
# Match the official Python image release and verify the PSF source archive.
if ! python3 -c 'import tarfile; assert hasattr(tarfile, "data_filter")' 2>/dev/null; then
  apt-get install -y build-essential libssl-dev zlib1g-dev libffi-dev libbz2-dev liblzma-dev
  runtime_python_version=3.12.15
  runtime_python_sha256=c2c4321961fab0fb999d66e0cecf521c2ab3994c7992873ea99e306c1094fd5a
  runtime_python_build="$(mktemp -d /tmp/flumen-python.XXXXXX)"
  cd "$runtime_python_build"
  curl --connect-timeout 15 --max-time 300 --retry 2 -fsSL "https://www.python.org/ftp/python/$runtime_python_version/Python-$runtime_python_version.tar.xz" -o python.tar.xz
  printf '%s  python.tar.xz\n' "$runtime_python_sha256" | sha256sum -c -
  tar -xJf python.tar.xz --strip-components=1
  ./configure --prefix=/opt/flumen-runtime-python --with-ensurepip=no
  make -j2
  make install
  ln -sf /opt/flumen-runtime-python/bin/python3.12 /usr/local/bin/python3
  hash -r
  cd /tmp
  rm -rf "$runtime_python_build"
fi
python3 -c 'import tarfile; assert hasattr(tarfile, "data_filter")'
docker pull node:24-bookworm-slim
install -m 0700 -d /var/lib/flumen-runtime
install -m 0755 -d /opt/flumen-runtime
