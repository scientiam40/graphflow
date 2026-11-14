import json
import threading
import urllib.error
import urllib.request
from http.cookiejar import CookieJar
from http.server import ThreadingHTTPServer

import pytest

from electromotiv_pipeline.ssp.server import handler
from electromotiv_pipeline.ssp.store import Store


def test_local_admin_entry_is_explicit_and_session_is_revoked(tmp_path, monkeypatch):
    store = Store(tmp_path / "ssp.sqlite3")
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler(store, tmp_path))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))
    base = f"http://127.0.0.1:{server.server_port}/api/ssp/"

    def request(path, body=None):
        req = urllib.request.Request(
            base + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"Content-Type": "application/json"},
        )
        with client.open(req) as response:
            return json.load(response)

    try:
        monkeypatch.delenv("SSP_LOCAL_ADMIN_LOGIN", raising=False)
        assert not request("auth-config")["local_admin"]
        with pytest.raises(urllib.error.HTTPError) as status_error:
            request("system-status")
        assert status_error.value.code == 401
        with pytest.raises(urllib.error.HTTPError) as error:
            request("login", {"login": "Админ"})
        assert error.value.code == 401
        monkeypatch.setenv("SSP_LOCAL_ADMIN_LOGIN", "1")
        assert request("auth-config")["local_admin"]
        assert request("login", {"login": "Админ"})["name"] == "Админ"
        assert request("me")["name"] == "Админ"
        monkeypatch.setattr("electromotiv_pipeline.ssp.health.status", lambda: {"mode": "test"})
        assert request("system-status") == {"mode": "test"}
        assert request("projects")
        request("logout", {})
        with pytest.raises(urllib.error.HTTPError) as error:
            request("me")
        assert error.value.code == 401
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)
