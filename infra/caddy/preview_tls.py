#!/usr/bin/env python3
"""Issue/renew a wildcard with REG.RU or Cloudflare; activate only after verified DNS and HTTPS."""
import argparse
import fcntl
import getpass
import hashlib
import os
from pathlib import Path
import re
import socket
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[2]
IMAGE = 'goacme/lego:v5.5.2@sha256:1944e8c36055beec47c7de6f15202b41128be75eea0ffa257f0c14d93c5155fd'
COMPOSE = ['docker', 'compose', '--env-file', str(ROOT / '.env'), '-f', str(ROOT / 'infra/docker-compose.platform-prod.yml')]


def command(args, data=None):
    result = subprocess.run(args, input=data or b'', stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=ROOT, timeout=120)
    if result.returncode:
        raise RuntimeError('command_failed:' + Path(args[0]).name)
    return result.stdout


def valid_domain(value):
    return len(value) <= 199 and re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?', value)


def atomic_write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, 'wb') as file:
            file.write(value)
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def verify_certificate(cert, key, domain, ca_file=None):
    # Exact wildcard SAN, validity, key match and a trusted chain are all required.
    decoded = ssl._ssl._test_decode_cert(str(cert))
    if ('DNS', '*.' + domain) not in decoded.get('subjectAltName', ()):
        raise RuntimeError('certificate_wrong_domain')
    command(['openssl', 'x509', '-in', str(cert), '-checkend', '86400', '-noout'])
    cert_pub = command(['openssl', 'x509', '-in', str(cert), '-pubkey', '-noout'])
    key_pub = command(['openssl', 'pkey', '-in', str(key), '-pubout'])
    if cert_pub.strip() != key_pub.strip():
        raise RuntimeError('certificate_key_mismatch')
    command(['openssl', 'verify', '-purpose', 'sslserver', '-untrusted', str(cert), *(['-CAfile', str(ca_file)] if ca_file else []), str(cert)])
    return hashlib.sha256(cert.read_bytes()).hexdigest()


def config(domain, fingerprint):
    return f'''*.{domain} {{
    tls /etc/caddy/preview-tls/{fingerprint}/fullchain.pem /etc/caddy/preview-tls/{fingerprint}/privkey.pem
    @compressible_game not header Range *
    encode @compressible_game zstd gzip
    header {{
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        >X-Content-Type-Options nosniff
        >Referrer-Policy no-referrer
        Content-Security-Policy "default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; script-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; style-src 'self' https: data: blob: 'unsafe-inline'; font-src 'self' https: data: blob:; connect-src *; img-src * data: blob:; media-src * blob:; frame-ancestors https://games.flumen.tech https://x.com https://twitter.com https://cards-frame.x.com https://cards-frame.twitter.com https://platform.x.com https://platform.twitter.com https://syndication.twitter.com"
    }}
    rewrite * /isolated-assets{{uri}}
    reverse_proxy platform-api:3200
}}
'''.encode()


def env_value():
    for line in (ROOT / '.env').read_text().splitlines():
        if line.startswith('PLATFORM_GAME_PREVIEW_DOMAIN='):
            return line.split('=', 1)[1].strip().strip('\"\'')
    return ''


def set_domain(value):
    path = ROOT / '.env'
    text = path.read_text()
    line = 'PLATFORM_GAME_PREVIEW_DOMAIN=' + value
    text, count = re.subn(r'^PLATFORM_GAME_PREVIEW_DOMAIN=.*$', lambda _: line, text, flags=re.M)
    if not count:
        text = text.rstrip('\n') + '\n' + line + '\n'
    atomic_write(path, text.encode())


def check_dns(domain, expected_ip):
    probe = 'g-' + uuid.uuid4().hex + '-1.' + domain
    ips = {entry[4][0] for entry in socket.getaddrinfo(probe, 443, type=socket.SOCK_STREAM)}
    if ips != {expected_ip}:
        raise RuntimeError('wildcard_dns_does_not_match_ingress')
    return probe


def reload_caddy():
    for attempt in range(5):
        try:
            command(COMPOSE + ['exec', '-T', 'caddy', 'caddy', 'reload', '--config', '-', '--adapter', 'caddyfile'], (ROOT / 'infra/caddy/Caddyfile.platform-prod').read_bytes())
            return
        except RuntimeError:
            if attempt == 4:
                raise
            time.sleep(2)


def selected_provider(state, explicit=None):
    path = state / 'dns-provider'
    provider = explicit or (path.read_text().strip() if path.exists() else 'regru')
    if provider not in ('regru', 'cloudflare'):
        raise RuntimeError('invalid_dns_provider')
    return provider


def dns_credentials(state, provider):
    credentials = state / 'credentials'
    names = ('username', 'password') if provider == 'regru' else ('cloudflare_dns_token',)
    for name in names:
        path = credentials / name
        if not path.is_file() or path.is_symlink() or path.stat().st_mode & 0o077 or not path.read_bytes().strip():
            raise RuntimeError('configure_private_dns_credentials_first')
    if provider == 'regru':
        return ['--env', 'REGRU_USERNAME_FILE=/credentials/username', '--env', 'REGRU_PASSWORD_FILE=/credentials/password', '--env', 'REGRU_PROPAGATION_TIMEOUT=600']
    # One token scoped to flumen.tech with Zone:Read and DNS:Edit. Never a Global API Key.
    return ['--env', 'CF_DNS_API_TOKEN_FILE=/credentials/cloudflare_dns_token', '--env', 'CF_ZONE_API_TOKEN_FILE=/credentials/cloudflare_dns_token', '--env', 'CLOUDFLARE_PROPAGATION_TIMEOUT=600']


def issue(state, domain, email, explicit_provider=None, force_renew=False):
    provider = selected_provider(state, explicit_provider)
    credentials = state / 'credentials'
    provider_env = dns_credentials(state, provider)
    acme = state / 'acme'
    acme.mkdir(exist_ok=True, mode=0o700)
    # GCP's recursive resolver can cache NXDOMAIN after TXT creation. Require
    # authoritative propagation; the CA still performs the real DNS-01 validation.
    args = ['docker', 'run', '--rm', '--user', f'{os.getuid()}:{os.getgid()}', *provider_env, '--mount', f'type=bind,src={credentials},dst=/credentials,readonly', '--mount', f'type=bind,src={acme},dst=/acme', IMAGE, '--log.format', 'json', 'run', *(['--renew-force'] if force_renew else []), '--path', '/acme', '--cert.name', 'flumen-games-wildcard', '--no-random-sleep', '--accept-tos', '--dns', provider, '--dns.resolvers', '1.1.1.1:53', '--dns.resolvers', '8.8.8.8:53', '--dns.propagation.disable-rns', '--domains', '*.' + domain, '--email', email]
    result = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, cwd=ROOT, timeout=1100)
    # Provider diagnostics can contain account identifiers. Keep them private.
    atomic_write(state / 'last-run.log', result.stdout)
    if result.returncode:
        raise RuntimeError('certificate_issue_failed_see_private_last_run_log')
    candidates = list((acme / 'certificates').rglob('*.crt'))
    for cert in candidates:
        key = cert.with_suffix('.key')
        if cert.name.endswith('.issuer.crt') or not key.exists():
            continue
        try:
            fingerprint = verify_certificate(cert, key, domain)
        except (RuntimeError, ssl.SSLError):
            continue
        destination = state / 'active' / fingerprint
        destination.mkdir(parents=True, exist_ok=True, mode=0o700)
        atomic_write(destination / 'fullchain.pem', cert.read_bytes())
        atomic_write(destination / 'privkey.pem', key.read_bytes())
        pending = config(domain, fingerprint)
        atomic_write(state / 'pending.config', pending)
        active = state / 'caddy' / 'game-origins.caddy'
        if active.exists() and env_value() == domain and active.read_bytes() != pending:
            before = active.read_bytes()
            try:
                atomic_write(active, pending)
                command(COMPOSE + ['run', '--rm', '--no-deps', '-T', 'caddy', 'caddy', 'validate', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile'])
                reload_caddy()
            except Exception:
                atomic_write(active, before)
                reload_caddy()
                raise
        atomic_write(state / 'dns-provider', provider.encode())
        print('Certificate verified; initial activation requires the enable command.')
        return
    raise RuntimeError('no_verified_wildcard_certificate_found')


def enable(state, domain, ip):
    pending = state / 'pending.config'
    if not pending.is_file():
        raise RuntimeError('issue_verified_certificate_first')
    probe = check_dns(domain, ip)
    active = state / 'caddy' / 'game-origins.caddy'
    before_config = active.read_bytes() if active.exists() else None
    before_domain = env_value()
    try:
        atomic_write(active, pending.read_bytes())
        command(COMPOSE + ['run', '--rm', '--no-deps', '-T', 'caddy', 'caddy', 'validate', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile'])
        command(COMPOSE + ['up', '-d', '--no-deps', 'caddy'])
        reload_caddy()
        # A random, non-existing game must give 404 over publicly trusted HTTPS.
        try:
            urllib.request.urlopen('https://' + probe + '/', timeout=20).close()
            raise RuntimeError('unexpected_preview_probe_response')
        except urllib.error.HTTPError as error:
            if error.code != 404:
                raise RuntimeError('unexpected_preview_probe_response') from None
        set_domain(domain)
        command(COMPOSE + ['up', '-d', '--no-deps', '--wait', '--wait-timeout', '90', 'platform-api'])
        print('Isolated addresses enabled. Verify a real draft and public game before declaring rollout complete.')
    except Exception:
        set_domain(before_domain)
        if before_config is None:
            active.unlink(missing_ok=True)
        else:
            atomic_write(active, before_config)
        reload_caddy()
        command(COMPOSE + ['up', '-d', '--no-deps', '--wait', '--wait-timeout', '90', 'platform-api'])
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['credentials', 'issue', 'renew', 'enable', 'check'])
    parser.add_argument('--force-renew', action='store_true', help='One-off provider migration check; never used by the daily timer')
    parser.add_argument('--provider', choices=['regru', 'cloudflare'])
    parser.add_argument('--domain', default='share-games.flumen.tech')
    parser.add_argument('--email', default='admin@flumen.tech')
    parser.add_argument('--ip', default='34.53.218.248')
    args = parser.parse_args()
    if not valid_domain(args.domain):
        raise RuntimeError('invalid_preview_domain')
    os.umask(0o077)
    state = ROOT / 'data/preview-tls'
    for directory in (state, state / 'credentials', state / 'active', state / 'caddy'):
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (state / 'state.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.action == 'credentials':
            provider = selected_provider(state, args.provider)
            if provider == 'cloudflare':
                token = getpass.getpass('Cloudflare DNS API token (not printed): ').strip()
                if not token:
                    raise RuntimeError('credentials_required')
                atomic_write(state / 'credentials/cloudflare_dns_token', token.encode())
            else:
                username = input('REG.RU API username: ').strip()
                password = getpass.getpass('REG.RU API password (not printed): ')
                if not username or not password:
                    raise RuntimeError('credentials_required')
                atomic_write(state / 'credentials/username', username.encode())
                atomic_write(state / 'credentials/password', password.encode())
            print('Private credentials saved on this host only. Active provider changes after successful issuance.')
        elif args.action in ('issue', 'renew'):
            issue(state, args.domain, args.email, args.provider, args.force_renew)
        elif args.action == 'enable':
            enable(state, args.domain, args.ip)
        else:
            check_dns(args.domain, args.ip)
            print('Wildcard DNS points to the expected ingress.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(str(error) if re.fullmatch(r'[a-z_]+(?::[a-z]+)?', str(error)) else 'preview_tls_operation_failed', file=sys.stderr)
        sys.exit(1)
