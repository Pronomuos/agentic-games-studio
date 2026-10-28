#!/usr/bin/env python3
"""Idempotent Google game delivery setup. Credentials stay in ignored mode-0600 files.

No existing VM, R2 object or DNS record is removed. `edge` starts billable forwarding.
"""
import argparse
import base64
import json
import http.client
import os
from pathlib import Path
import re
import secrets
import ssl
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[2]
PRIVATE = ROOT / 'data/gcp-cdn'
NAME = 'flumen-game-cdn'
CERTIFICATE = NAME + '-managed'
DOMAIN = 'share-games.flumen.tech'
TLS = ssl.create_default_context(cafile='/etc/ssl/cert.pem' if Path('/etc/ssl/cert.pem').exists() else None)
GAME_CSP = "default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; script-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; style-src 'self' https: data: blob: 'unsafe-inline'; font-src 'self' https: data: blob:; connect-src *; img-src * data: blob:; media-src * blob:; frame-ancestors https://games.flumen.tech"


def game_response_headers(headers, extra_headers=()):
    # Replace rather than append: browsers enforce all CSP headers together.
    result = []
    replaced = False
    for header in headers:
        if header.split(':', 1)[0].strip().lower() == 'content-security-policy':
            if not replaced:
                result.append('Content-Security-Policy: ' + GAME_CSP)
                replaced = True
        else:
            result.append(header)
    if not replaced:
        result.append('Content-Security-Policy: ' + GAME_CSP)
    return result + [header for header in extra_headers if header not in result]


def private_json(name, value=None):
    PRIVATE.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = PRIVATE / name
    if PRIVATE.is_symlink() or path.is_symlink():
        raise RuntimeError('private_path_is_symlink')
    if value is None:
        return json.loads(path.read_text()) if path.exists() else None
    temp = path.with_suffix('.tmp')
    fd = os.open(temp, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600)
    with os.fdopen(fd, 'w') as output:
        json.dump(value, output)
    os.chmod(temp, 0o600)
    temp.replace(path)
    return value


class Google:
    def __init__(self, project):
        self.project = project
        self.token = subprocess.check_output(['gcloud', 'auth', 'print-access-token'], text=True).strip()
        self.compute = f'https://compute.googleapis.com/compute/v1/projects/{project}'
        self.cm = f'https://certificatemanager.googleapis.com/v1/projects/{project}/locations/global'

    def call(self, method, url, body=None, missing=False):
        retry_safe = method == 'GET' or url.endswith(('/validate', '/listNetworkEndpoints'))
        if method == 'POST' and url.startswith(self.compute) and not retry_safe:
            url += ('&' if '?' in url else '?') + 'requestId=' + str(uuid.uuid4())
            retry_safe = True
        for attempt in range(3):
            try:
                return self._call(method, url, body, missing)
            except (urllib.error.URLError, http.client.RemoteDisconnected, TimeoutError):
                if not retry_safe or attempt == 2:
                    raise
                time.sleep(attempt + 1)

    def _call(self, method, url, body=None, missing=False):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(url, data=data, method=method, headers={
            'Authorization': 'Bearer ' + self.token, 'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=45, context=TLS) as response:
                raw = response.read()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as error:
            if missing and error.code == 404:
                return None
            # Never include request headers, secret key bodies or signed URLs.
            if error.code in (429, 500, 502, 503, 504):
                raise
            try:
                detail = json.loads(error.read() or '{}').get('error', {})
            except ValueError:
                detail = {'message': 'non_json_response'}
            raise RuntimeError(f'Google API {error.code}: {("request_failed" if body and any(k.lower() in ("keyvalue", "password", "secret") for k in body) else detail.get("message", "request_failed"))}') from None

    def wait(self, operation):
        if not operation:
            return
        if operation.get('kind') == 'compute#operation':
            url = operation['selfLink']
            for _ in range(180):
                if operation.get('status') == 'DONE':
                    if operation.get('error'):
                        raise RuntimeError(json.dumps(operation['error']))
                    return
                time.sleep(2)
                operation = self.call('GET', url)
            raise RuntimeError('compute_operation_timeout')
        elif operation.get('name', '').startswith('projects/') and 'operations/' in operation['name']:
            url = 'https://certificatemanager.googleapis.com/v1/' + operation['name']
            for _ in range(120):
                if operation.get('done'):
                    if operation.get('error'):
                        raise RuntimeError(json.dumps(operation['error']))
                    return
                time.sleep(2)
                operation = self.call('GET', url)
            raise RuntimeError('certificate_operation_timeout')

    def ensure(self, url, body):
        existing = self.call('GET', url + '/' + body['name'], missing=True)
        if existing:
            return existing
        self.wait(self.call('POST', url, body))
        return self.call('GET', url + '/' + body['name'])

    def enable(self, service):
        subprocess.run(['gcloud', 'services', 'enable', service, '--project', self.project, '--quiet'], check=True)

    def bucket(self):
        return f'{self.project}-game-assets'

    def storage(self):
        bucket = self.bucket()
        base = 'https://storage.googleapis.com/storage/v1'
        existing = self.call('GET', f'{base}/b/{bucket}', missing=True)
        if not existing:
            self.call('POST', f'{base}/b?project={self.project}', {
                'name': bucket, 'location': 'EUROPE-WEST1', 'storageClass': 'STANDARD',
                'iamConfiguration': {'uniformBucketLevelAccess': {'enabled': True}, 'publicAccessPrevention': 'enforced'},
                'softDeletePolicy': {'retentionDurationSeconds': '604800'},
                'cors': [{'origin': ['https://games.flumen.tech'], 'method': ['PUT', 'GET', 'HEAD'],
                          'responseHeader': ['Content-Type', 'Content-Length', 'ETag'], 'maxAgeSeconds': 3600}]})
        elif existing.get('iamConfiguration', {}).get('publicAccessPrevention') != 'enforced':
            raise RuntimeError('existing_bucket_does_not_enforce_private_access')
        email = f'flumen-game-storage@{self.project}.iam.gserviceaccount.com'
        sa = f'https://iam.googleapis.com/v1/projects/{self.project}/serviceAccounts/{email}'
        if not self.call('GET', sa, missing=True):
            self.call('POST', f'https://iam.googleapis.com/v1/projects/{self.project}/serviceAccounts', {
                'accountId': 'flumen-game-storage', 'serviceAccount': {'displayName': 'Flumen private game object storage'}})
        self.member('roles/storage.objectAdmin', 'serviceAccount:' + email)
        credentials = private_json('gcs.json')
        if credentials:
            if credentials.get('bucket') != bucket or credentials.get('serviceAccount') != email:
                raise RuntimeError('credential_scope_mismatch')
        else:
            key = self.call('POST', f'{base}/projects/{self.project}/hmacKeys?serviceAccountEmail={email}')
            credentials = private_json('gcs.json', {'bucket': bucket, 'serviceAccount': email,
                'accessKeyId': key['metadata']['accessId'], 'secretAccessKey': key['secret']})
        print(json.dumps({'bucket': bucket, 'location': 'europe-west1', 'publicAccess': False, 'hmacStoredPrivately': True}))

    def member(self, role, member):
        url = f'https://storage.googleapis.com/storage/v1/b/{self.bucket()}/iam'
        policy = self.call('GET', url)
        if any(binding.get('role') == role and member in binding.get('members', []) for binding in policy.get('bindings', [])):
            return
        binding = next((b for b in policy.setdefault('bindings', []) if b['role'] == role and not b.get('condition')), None)
        if binding is None:
            binding = {'role': role, 'members': []}
            policy['bindings'].append(binding)
        binding['members'].append(member)
        self.call('PUT', url, policy)

    def certificate(self):
        self.enable('certificatemanager.googleapis.com')
        auth_name = NAME + '-dns'
        auth = self.call('GET', self.cm + '/dnsAuthorizations/' + auth_name, missing=True)
        if not auth:
            self.wait(self.call('POST', self.cm + '/dnsAuthorizations?dns_authorization_id=' + auth_name,
                {'domain': DOMAIN, 'type': 'PER_PROJECT_RECORD', 'description': 'REG.RU stays authoritative'}))
            auth = self.call('GET', self.cm + '/dnsAuthorizations/' + auth_name)
        record = auth['dnsResourceRecord']
        private_json('dns.json', {'certificate': record})
        # Issue only after public DNS sees the CNAME, avoiding CA failure backoff.
        public_url = 'https://dns.google/resolve?' + urllib.parse.urlencode({'name': record['name'], 'type': 'CNAME'})
        with urllib.request.urlopen(public_url, timeout=20, context=TLS) as response:
            resolved = json.load(response)
        if not any(item.get('type') == 5 and item.get('data', '').rstrip('.') == record['data'].rstrip('.') for item in resolved.get('Answer', [])):
            print(json.dumps({'dnsRecord': record, 'waitingForPublicDns': True}))
            return
        cert = self.call('GET', self.cm + '/certificates/' + CERTIFICATE, missing=True)
        if not cert:
            self.wait(self.call('POST', self.cm + '/certificates?certificate_id=' + CERTIFICATE, {
                'managed': {'domains': ['*.' + DOMAIN], 'dnsAuthorizations': [auth['name']]}}))
        private_json('dns.json', {'certificate': record})
        print(json.dumps({'dnsRecord': record, 'certificate': CERTIFICATE, 'publicDnsVerified': True}))

    def logging(self):
        # Preserve useful clean-request logs, but never retain preview grants or CDN capabilities.
        url = f'https://logging.googleapis.com/v2/projects/{self.project}/sinks/_Default'
        sink = self.call('GET', url)
        exclusions = sink.get('exclusions', [])
        wanted = 'resource.type="http_load_balancer" AND (resource.labels.url_map_name="flumen-game-cdn" OR resource.labels.url_map_name="flumen-game-cdn-http")'
        existing = next((x for x in exclusions if x['name'] == 'flumen-game-capabilities'), None)
        if existing and existing.get('filter') != wanted:
            existing['filter'] = wanted
            self.call('PATCH', url + '?updateMask=exclusions', {'exclusions': exclusions})
        if not existing:
            exclusions.append({'name': 'flumen-game-capabilities', 'description': 'Application logs and metrics only; no raw client IPs, grants or CDN signatures',
                'filter': 'resource.type="http_load_balancer" AND (resource.labels.url_map_name="flumen-game-cdn" OR resource.labels.url_map_name="flumen-game-cdn-http")'})
            self.call('PATCH', url + '?updateMask=exclusions', {'exclusions': exclusions})

    def edge(self, activate=True):
        if not private_json('gcs.json'):
            raise RuntimeError('run_storage_first')
        cert = self.call('GET', self.cm + '/certificates/' + CERTIFICATE)
        global_base = self.compute + '/global'
        bucket = self.ensure(global_base + '/backendBuckets', {
            'name': NAME, 'bucketName': self.bucket(), 'enableCdn': True,
            'compressionMode': 'AUTOMATIC',
            'cdnPolicy': {'cacheMode': 'CACHE_ALL_STATIC', 'signedUrlCacheMaxAgeSec': '600', 'negativeCaching': False, 'serveWhileStale': 0},
            'customResponseHeaders': ['X-Flumen-Delivery: google-cdn', 'Referrer-Policy: no-referrer',
                'X-Content-Type-Options: nosniff', 'Service-Worker-Allowed: /',
                'Content-Security-Policy: ' + GAME_CSP]})
        extra_headers = ['X-Flumen-Cache-Status: {cdn_cache_status}', 'Cross-Origin-Resource-Policy: same-origin', 'Strict-Transport-Security: max-age=31536000; includeSubDomains']
        headers = bucket.get('customResponseHeaders', [])
        # ensure() retains an existing bucket; update its policy as well as new buckets.
        headers = game_response_headers(headers, extra_headers)
        if headers != bucket.get('customResponseHeaders', []):
            self.wait(self.call('PATCH', bucket['selfLink'], {'customResponseHeaders': headers}))
        key = private_json('cdn-key.json')
        if not key:
            key = private_json('cdn-key.json', {'keyName': 'flumen-v1', 'keyValue': base64.urlsafe_b64encode(secrets.token_bytes(16)).decode()})
        if key['keyName'] not in bucket.get('cdnPolicy', {}).get('signedUrlKeyNames', []):
            self.wait(self.call('POST', bucket['selfLink'] + '/addSignedUrlKey', key))
        number = cert['name'].split('/')[1]
        if not number.isdigit():
            number = subprocess.check_output(['gcloud', 'projects', 'describe', self.project, '--format=value(projectNumber)'], text=True).strip()
        self.member('roles/storage.objectViewer', f'serviceAccount:service-{number}@cloud-cdn-fill.iam.gserviceaccount.com')
        neg = self.ensure(global_base + '/networkEndpointGroups', {'name': NAME + '-origin', 'networkEndpointType': 'INTERNET_FQDN_PORT', 'defaultPort': 443})
        endpoints = self.call('POST', neg['selfLink'] + '/listNetworkEndpoints', {})
        if not endpoints.get('items'):
            self.wait(self.call('POST', neg['selfLink'] + '/attachNetworkEndpoints', {'networkEndpoints': [{'fqdn': 'games-api.flumen.tech', 'port': 443}]}))
        origin = self.ensure(global_base + '/backendServices', {
            'name': NAME + '-origin', 'protocol': 'HTTPS', 'loadBalancingScheme': 'EXTERNAL_MANAGED',
            'timeoutSec': 60, 'enableCDN': False, 'backends': [{'group': neg['selfLink']}],
            'logConfig': {'enable': False}})
        config = self.url_map(origin['selfLink'], bucket['selfLink'])
        self.ensure(global_base + '/urlMaps', config)
        validation = self.call('POST', global_base + '/urlMaps/' + NAME + '/validate', {'resource': config, 'loadBalancingScheme': 'EXTERNAL_MANAGED'})
        if not validation.get('result', {}).get('loadSucceeded') or validation.get('result', {}).get('testFailures'):
            raise RuntimeError('url_map_validation_failed: ' + json.dumps(validation))
        cmap = self.cm + '/certificateMaps/' + NAME
        if not self.call('GET', cmap, missing=True):
            self.wait(self.call('POST', self.cm + '/certificateMaps?certificate_map_id=' + NAME, {}))
        entry_url = cmap + '/certificateMapEntries/' + NAME
        entry = self.call('GET', entry_url, missing=True)
        if not entry:
            self.wait(self.call('POST', cmap + '/certificateMapEntries?certificate_map_entry_id=' + NAME, {'hostname': '*.' + DOMAIN, 'certificates': [cert['name']]}))
        elif entry.get('certificates') != [cert['name']]:
            self.wait(self.call('PATCH', entry_url + '?updateMask=certificates', {'certificates': [cert['name']]}))
        self.logging()
        if not activate:
            print(json.dumps({'prepared': True, 'urlMapValidated': True, 'forwardingBillable': False, 'certificateState': cert.get('managed', {}).get('state')}))
            return
        if cert.get('managed', {}).get('state') != 'ACTIVE':
            raise RuntimeError('wildcard_certificate_not_active_add_the_DNS_record_first')
        address = self.ensure(global_base + '/addresses', {'name': NAME, 'ipVersion': 'IPV4', 'addressType': 'EXTERNAL', 'networkTier': 'PREMIUM'})
        proxy = self.ensure(global_base + '/targetHttpsProxies', {'name': NAME, 'urlMap': global_base + '/urlMaps/' + NAME,
            'certificateMap': '//certificatemanager.googleapis.com/' + cmap.split('/v1/')[1]})
        self.ensure(global_base + '/forwardingRules', {'name': NAME, 'IPAddress': address['address'], 'IPProtocol': 'TCP',
            'portRange': '443', 'target': proxy['selfLink'], 'loadBalancingScheme': 'EXTERNAL_MANAGED', 'networkTier': 'PREMIUM'})
        http_map = self.ensure(global_base + '/urlMaps', {'name': NAME + '-http', 'defaultUrlRedirect': {
            'httpsRedirect': True, 'redirectResponseCode': 'MOVED_PERMANENTLY_DEFAULT', 'stripQuery': False}})
        http_proxy = self.ensure(global_base + '/targetHttpProxies', {'name': NAME, 'urlMap': http_map['selfLink']})
        self.ensure(global_base + '/forwardingRules', {'name': NAME + '-http', 'IPAddress': address['address'], 'IPProtocol': 'TCP',
            'portRange': '80', 'target': http_proxy['selfLink'], 'loadBalancingScheme': 'EXTERNAL_MANAGED', 'networkTier': 'PREMIUM'})
        private_json('edge.json', {'project': self.project, 'address': address['address'], 'domain': DOMAIN})
        print(json.dumps({'address': address['address'], 'https': True, 'dnsChanged': False, 'forwardingBillable': True}))

    def url_map(self, origin, bucket):
        parameters = [{'name': name, 'presentMatch': True} for name in ['Expires', 'KeyName', 'Signature']]
        return {'name': NAME, 'defaultService': origin,
            'hostRules': [{'hosts': ['*.' + DOMAIN], 'pathMatcher': 'games'}],
            'pathMatchers': [{'name': 'games', 'defaultService': origin, 'routeRules': [{
                'priority': 1, 'matchRules': [{'prefixMatch': '/__flumen_cdn/', 'queryParameterMatches': parameters}],
                'service': bucket, 'routeAction': {'urlRewrite': {'pathPrefixRewrite': '/'}},
                'headerAction': {'requestHeadersToRemove': ['Cookie', 'Authorization']}}]}]}

    def status(self):
        status = {'project': self.project, 'bucket': bool(self.call('GET', 'https://storage.googleapis.com/storage/v1/b/' + self.bucket(), missing=True))}
        cert = self.call('GET', self.cm + '/certificates/' + CERTIFICATE, missing=True)
        if cert:
            status['certificate'] = cert.get('managed', {})
        status['forwarding'] = bool(self.call('GET', self.compute + '/global/forwardingRules/' + NAME, missing=True))
        print(json.dumps(status))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['storage', 'certificate', 'prepare', 'edge', 'status'])
    parser.add_argument('--project', default='flumen-506007')
    args = parser.parse_args()
    if not re.fullmatch(r'[a-z][a-z0-9-]{4,61}[a-z0-9]', args.project):
        parser.error('invalid project')
    google = Google(args.project)
    if args.action == 'prepare':
        google.edge(activate=False)
    else:
        getattr(google, args.action)()


if __name__ == '__main__':
    main()
