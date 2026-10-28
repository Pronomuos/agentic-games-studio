#!/usr/bin/env python3
"""Run on the existing games VM. Reads registrar credentials only on that host."""
import argparse
from datetime import datetime, timezone
import ipaddress
import json
import os
from pathlib import Path
import re
import sys
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
CREDS = ROOT / 'data/preview-tls/credentials'
BACKUPS = ROOT / 'data/gcp-cdn/dns-backups'
ZONE = 'flumen.tech'


def api(command, **parameters):
    for filename in ['username', 'password']:
        path = CREDS / filename
        if path.is_symlink() or path.stat().st_mode & 0o077:
            raise RuntimeError('unsafe_registrar_credentials')
    payload = dict(username=(CREDS/'username').read_text().strip(), password=(CREDS/'password').read_text().strip(), domains=[{'dname': ZONE}], **parameters)
    data = urllib.parse.urlencode({'input_format': 'json', 'output_format': 'json', 'show_input_params': '0', 'input_data': json.dumps(payload)}).encode()
    request = urllib.request.Request('https://api.reg.ru/api/regru2/zone/' + command, data=data, headers={'Content-Type': 'application/x-www-form-urlencoded'})
    with urllib.request.urlopen(request, timeout=40) as response:
        result = json.load(response)
    if result.get('result') != 'success':
        raise RuntimeError('registrar_' + str(result.get('error_code', 'failed')))
    domains = result.get('answer', {}).get('domains', [])
    for domain in domains:
        if domain.get('result') == 'error' or domain.get('error_code'):
            raise RuntimeError('registrar_domain_' + str(domain.get('error_code', 'failed')))
    return result.get('answer', {})


def records():
    answer = api('get_resource_records')
    domains = answer.get('domains', [])
    if len(domains) != 1 or not isinstance(domains[0].get('rrs'), list):
        raise RuntimeError('unexpected_zone_response')
    return domains[0]['rrs']


def backup(value):
    BACKUPS.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = BACKUPS / (datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ') + '.json')
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as output:
        json.dump(value, output)


def ensure_record(record, current):
    name, kind, value = record['name'].rstrip('.').lower(), record['type'], record['data'].rstrip('.')
    if not name.endswith('.' + ZONE):
        raise RuntimeError('wrong_zone')
    subname = name[:-len('.' + ZONE)]
    existing = [rr for rr in current if rr['subname'].rstrip('.').lower() == subname]
    if kind == 'CNAME':
        if not re.fullmatch(r'_acme-challenge_[a-z0-9]+\.share-games\.flumen\.tech', name) or not value.endswith('.authorize.certificatemanager.goog'):
            raise RuntimeError('unsupported_certificate_record')
        if any(rr['rectype'] == 'CNAME' and rr['content'].rstrip('.') == value for rr in existing):
            return False
        if existing:
            raise RuntimeError('existing_record_conflicts')
        api('add_cname', subdomain=subname, canonical_name=value + '.')
    elif kind == 'A':
        if not (subname == '*.share-games' or re.fullmatch(r'[gp]-[a-f0-9]{1,40}-[1-9][0-9]{0,9}\.share-games', subname)):
            raise RuntimeError('unsupported_game_record')
        if not ipaddress.ip_address(value).is_global:
            raise RuntimeError('address_not_public')
        if any(rr['rectype'] == 'A' and rr['content'] == value for rr in existing):
            return False
        if existing:
            # Replace only the old A record; unrelated records are never removed.
            if len(existing) != 1 or existing[0]['rectype'] != 'A':
                raise RuntimeError('existing_record_conflicts')
            old = existing[0]['content']
            api('remove_record', subdomain=subname, record_type='A', content=old)
            try:
                api('add_alias', subdomain=subname, ipaddr=value)
            except Exception:
                api('add_alias', subdomain=subname, ipaddr=old)
                raise
        else:
            api('add_alias', subdomain=subname, ipaddr=value)
    else:
        raise RuntimeError('unsupported_record_type')
    updated = records()
    if not any(rr['subname'].rstrip('.').lower() == subname and rr['rectype'] == kind and rr['content'].rstrip('.') == value for rr in updated):
        raise RuntimeError('record_verification_failed')
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['inspect', 'ensure'])
    args = parser.parse_args()
    current = records()
    backup(current)
    if args.action == 'inspect':
        print(json.dumps({'recordCount': len(current), 'gameRecords': [rr for rr in current if rr['subname'].endswith('share-games')], 'backupSaved': True}))
    else:
        record = json.load(sys.stdin)
        changed = ensure_record(record, current)
        print(json.dumps({'changed': changed, 'verified': True, 'record': record, 'backupSaved': True}))


if __name__ == '__main__':
    main()
