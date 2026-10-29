import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
ROOT = Path(__file__).resolve().parents[1]
def module(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT/path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result
cdn = module('gcp_cdn', Path('infra/gcp/game_cdn.py'))
dns = module('gcp_dns', Path('infra/gcp/regru_dns.py'))
class CdnTests(unittest.TestCase):
    def test_existing_bucket_policy_is_replaced_without_losing_other_headers(self):
        before = ['X-Flumen-Delivery: google-cdn', "Content-Security-Policy: default-src 'self'", 'content-security-policy: another-old-policy', 'Referrer-Policy: no-referrer']
        after = cdn.game_response_headers(before, ['Strict-Transport-Security: max-age=31536000'])
        self.assertEqual([h for h in after if h.lower().startswith('content-security-policy:')], ['Content-Security-Policy: ' + cdn.GAME_CSP])
        self.assertIn('X-Flumen-Delivery: google-cdn', after)
        self.assertIn('Referrer-Policy: no-referrer', after)
        self.assertIn('Strict-Transport-Security: max-age=31536000', after)
        self.assertEqual(cdn.game_response_headers(after, ['Strict-Transport-Security: max-age=31536000']), after)

    def test_only_signed_asset_aliases_route_to_private_bucket(self):
        config=cdn.Google.url_map(None,'origin','private-bucket')
        self.assertEqual(config['defaultService'],'origin')
        matcher=config['pathMatchers'][0]
        self.assertEqual(matcher['defaultService'],'origin')
        rule=matcher['routeRules'][0]
        self.assertEqual(rule['service'],'private-bucket')
        self.assertEqual(rule['matchRules'][0]['prefixMatch'],'/__flumen_cdn/')
        self.assertEqual({p['name'] for p in rule['matchRules'][0]['queryParameterMatches']},{'Signature','Expires','KeyName'})
        self.assertEqual(rule['routeAction']['urlRewrite']['pathPrefixRewrite'],'/')
        self.assertEqual(set(rule['headerAction']['requestHeadersToRemove']),{'Cookie','Authorization'})
    def test_credential_files_private_and_roundtrip(self):
        with TemporaryDirectory() as folder, patch.object(cdn,'PRIVATE',Path(folder)/'private'):
            value={'secret':'test-only'}
            cdn.private_json('test.json',value)
            self.assertEqual(cdn.private_json('test.json'),value)
            self.assertEqual((cdn.PRIVATE/'test.json').stat().st_mode & 0o777,0o600)
            self.assertEqual(cdn.PRIVATE.stat().st_mode & 0o777,0o700)
    def test_symlinked_secret_rejected(self):
        with TemporaryDirectory() as folder, patch.object(cdn,'PRIVATE',Path(folder)/'private'):
            cdn.PRIVATE.mkdir();(cdn.PRIVATE/'test.json').symlink_to(Path(folder)/'outside')
            with self.assertRaisesRegex(RuntimeError,'symlink'):cdn.private_json('test.json',{'secret':'x'})
    def test_certificate_record_never_replaces_existing_record(self):
        record={'name':'_acme-challenge_test.share-games.flumen.tech.','type':'CNAME','data':'x.authorize.certificatemanager.goog.'}
        existing=[{'subname':'_acme-challenge_test.share-games','rectype':'TXT','content':'keep'}]
        with patch.object(dns,'api') as api:
            with self.assertRaisesRegex(RuntimeError,'conflicts'):dns.ensure_record(record,existing)
            api.assert_not_called()
    def test_wildcard_is_scoped_and_failed_replace_restores_old_address(self):
        record={'name':'*.share-games.flumen.tech','type':'A','data':'8.8.8.8'}
        existing=[{'subname':'*.share-games','rectype':'A','content':'34.53.218.248'}]
        calls=[]
        def api(command,**kwargs):
            calls.append((command,kwargs))
            if command=='add_alias' and kwargs['ipaddr']=='8.8.8.8':raise RuntimeError('test_failure')
        with patch.object(dns,'api',api):
            with self.assertRaisesRegex(RuntimeError,'test_failure'):dns.ensure_record(record,existing)
        self.assertEqual(calls[-1],('add_alias',{'subdomain':'*.share-games','ipaddr':'34.53.218.248'}))
        with self.assertRaisesRegex(RuntimeError,'unsupported_game'):dns.ensure_record({'name':'games.flumen.tech','type':'A','data':'8.8.8.8'},[])
    def test_idempotent_canary_and_private_ip_rejected(self):
        record={'name':'g-abcdef-3.share-games.flumen.tech','type':'A','data':'8.8.8.8'}
        current=[{'subname':'g-abcdef-3.share-games','rectype':'A','content':'8.8.8.8'}]
        with patch.object(dns,'api') as api:
            self.assertFalse(dns.ensure_record(record,current));api.assert_not_called()
        with self.assertRaisesRegex(RuntimeError,'not_public'):dns.ensure_record({**record,'data':'127.0.0.1'},[])
if __name__=='__main__':unittest.main()
