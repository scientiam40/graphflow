import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from electromotiv_pipeline.ssp.health import probe, status


def test_unavailable_dependencies_are_not_reported_as_ready(monkeypatch):
    monkeypatch.setenv("SSP_719_URL", "http://127.0.0.1:1")
    monkeypatch.setenv("SSP_GRAPH_HEALTH_URL", "http://127.0.0.1:1/health")
    monkeypatch.setenv("GRAPHFLOW_RUN_MODE", "demo")
    assert status() == {"mode": "demo", "module719": False, "graph": False}


def test_probe_requires_success_not_authentication_or_failure():
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200 if self.path == "/ready" else 401)
            self.end_headers()

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        base = f"http://127.0.0.1:{server.server_port}"
        assert probe(base + "/ready")
        assert not probe(base + "/private")
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
