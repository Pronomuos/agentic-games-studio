import importlib.util
from pathlib import Path
import os
import subprocess
import shutil
import tempfile
import unittest
import urllib.error
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('preview_tls', Path(__file__).resolve().parents[1] / 'infra/caddy/preview_tls.py')
tls = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tls)


class PreviewTLS(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.temp.name)
        def run(*args):
            subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        run('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', str(cls.root/'ca.key'), '-out', str(cls.root/'ca.crt'), '-subj', '/CN=Flumen local test CA', '-days', '2')
        run('openssl', 'req', '-newkey', 'rsa:2048', '-nodes', '-keyout', str(cls.root/'leaf.key'), '-out', str(cls.root/'leaf.csr'), '-subj', '/CN=*.preview.example')
        (cls.root/'ext').write_text('subjectAltName=DNS:*.preview.example\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n')
        run('openssl', 'x509', '-req', '-in', str(cls.root/'leaf.csr'), '-CA', str(cls.root/'ca.crt'), '-CAkey', str(cls.root/'ca.key'), '-CAcreateserial', '-out', str(cls.root/'leaf.crt'), '-days', '2', '-extfile', str(cls.root/'ext'))

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_trusted_wildcard_matches_key_and_stable_fingerprint(self):
        value=tls.verify_certificate(self.root/'leaf.crt',self.root/'leaf.key','preview.example',self.root/'ca.crt')
        self.assertRegex(value,r'^[a-f0-9]{64}$')

    def test_rejects_wrong_domain_key_and_untrusted_chain(self):
        for key,domain,ca in [('leaf.key','other.example','ca.crt'),('ca.key','preview.example','ca.crt'),('leaf.key','preview.example',None)]:
            with self.subTest(key=key,domain=domain,ca=ca),self.assertRaises(RuntimeError):
                tls.verify_certificate(self.root/'leaf.crt',self.root/key,domain,self.root/ca if ca else None)

    def test_atomic_files_are_private_and_no_partial_content_remains(self):
        path=self.root/'private/output'
        tls.atomic_write(path,b'first');tls.atomic_write(path,b'second')
        self.assertEqual(path.read_bytes(),b'second')
        self.assertEqual(path.stat().st_mode&0o777,0o600)
        self.assertEqual([p.name for p in path.parent.iterdir()],['output'])

    def test_dns_provider_defaults_to_registrar_and_rejects_unknown(self):
        with tempfile.TemporaryDirectory() as temp:
            state=Path(temp)
            self.assertEqual(tls.selected_provider(state),'regru')
            self.assertEqual(tls.selected_provider(state,'cloudflare'),'cloudflare')
            (state/'dns-provider').write_text('cloudflare')
            self.assertEqual(tls.selected_provider(state),'cloudflare')
            with self.assertRaises(RuntimeError):tls.selected_provider(state,'unknown')

    def test_dns_credentials_are_file_backed_and_scoped_for_both_providers(self):
        with tempfile.TemporaryDirectory() as temp:
            state=Path(temp);(state/'credentials').mkdir()
            for name in ('username','password','cloudflare_dns_token'):
                tls.atomic_write(state/'credentials'/name,b'private-test-value')
            for provider in ('regru','cloudflare'):
                flags=tls.dns_credentials(state,provider)
                self.assertNotIn('private-test-value',' '.join(flags))
                self.assertIn('_FILE=', ' '.join(flags))
            self.assertIn('CF_ZONE_API_TOKEN_FILE=', ' '.join(tls.dns_credentials(state,'cloudflare')))
            (state/'credentials/cloudflare_dns_token').chmod(0o644)
            with self.assertRaises(RuntimeError):tls.dns_credentials(state,'cloudflare')

    def test_cloudflare_becomes_active_only_after_successful_verified_issuance(self):
        for success in (False,True):
            with self.subTest(success=success),tempfile.TemporaryDirectory() as temp:
                state=Path(temp);(state/'credentials').mkdir();(state/'acme/certificates').mkdir(parents=True)
                tls.atomic_write(state/'credentials/cloudflare_dns_token',b'private-test-token')
                tls.atomic_write(state/'dns-provider',b'regru')
                shutil.copyfile(self.root/'leaf.crt',state/'acme/certificates/test.crt')
                shutil.copyfile(self.root/'leaf.key',state/'acme/certificates/test.key')
                result=subprocess.CompletedProcess([],0 if success else 1,stdout=b'private-provider-log')
                with patch.object(tls.subprocess,'run',return_value=result) as run,patch.object(tls,'verify_certificate',return_value='a'*64):
                    if success:tls.issue(state,'preview.example','test@example.com','cloudflare',force_renew=True)
                    else:
                        with self.assertRaises(RuntimeError):tls.issue(state,'preview.example','test@example.com','cloudflare')
                    args=run.call_args.args[0]
                    self.assertEqual(args[args.index('--dns')+1],'cloudflare')
                    self.assertEqual('--renew-force' in args,success)
                    self.assertNotIn('private-test-token',' '.join(args))
                self.assertEqual((state/'dns-provider').read_text(),'cloudflare' if success else 'regru')

    def test_activation_failure_restores_only_domain_setting_and_previous_config(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);(root/'.env').write_text('OTHER_SETTING=preserved\nPLATFORM_GAME_PREVIEW_DOMAIN=old.example\n')
            state=root/'state';(state/'caddy').mkdir(parents=True);(state/'pending.config').write_bytes(b'new config');active=state/'caddy/game-origins.caddy';active.write_bytes(b'old config')
            failures=[True]
            def command(args,*unused):
                if args[-1]=='platform-api' and failures:
                    failures.pop();raise RuntimeError('command_failed:docker')
                return b''
            error=urllib.error.HTTPError('https://probe.preview.example/',404,'Not Found',None,None)
            with patch.object(tls,'ROOT',root),patch.object(tls,'command',side_effect=command),patch.object(tls,'check_dns',return_value='probe.preview.example'),patch.object(tls,'reload_caddy'),patch.object(tls.urllib.request,'urlopen',side_effect=error):
                with self.assertRaises(RuntimeError):tls.enable(state,'preview.example','1.2.3.4')
            self.assertEqual((root/'.env').read_text(),'OTHER_SETTING=preserved\nPLATFORM_GAME_PREVIEW_DOMAIN=old.example\n')
            self.assertEqual(active.read_bytes(),b'old config')


if __name__=='__main__':
    unittest.main()
