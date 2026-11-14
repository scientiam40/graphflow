import os
import subprocess
import sys

from django.conf import settings
from django.test import SimpleTestCase


class DeploymentSettingsTests(SimpleTestCase):
    def probe(self, secret, proxy="0"):
        environment = dict(
            os.environ,
            GRAPHFLOW_DEV="0",
            GRAPHFLOW_SQLITE="0",
            GRAPHFLOW_SECRET_KEY=secret,
            GRAPHFLOW_TRUST_PROXY=proxy,
        )
        return subprocess.run(
            [
                sys.executable,
                "-c",
                "from config import settings as s; "
                "assert not s.DEBUG; assert s.SESSION_COOKIE_SECURE; "
                "assert s.CSRF_COOKIE_SECURE; assert s.SECURE_SSL_REDIRECT; "
                "print(getattr(s, 'SECURE_PROXY_SSL_HEADER', None))",
            ],
            cwd=settings.BASE_DIR,
            env=environment,
            capture_output=True,
            text=True,
            timeout=15,
        )

    def test_production_rejects_example_and_weak_secret(self):
        for secret in ["short", "replace-with-a-unique-random-secret-at-least-50-characters-long"]:
            self.assertNotEqual(self.probe(secret).returncode, 0)

    def test_proxy_trust_is_opt_in_and_secure_cookies_are_required(self):
        direct = self.probe("test-only-" + "x" * 64)
        proxy = self.probe("test-only-" + "x" * 64, "1")
        self.assertEqual(direct.returncode, 0, direct.stderr)
        self.assertEqual(proxy.returncode, 0, proxy.stderr)
        self.assertIn("None", direct.stdout)
        self.assertIn("HTTP_X_FORWARDED_PROTO", proxy.stdout)
