"""HTTP smoke test against an isolated local Graphflow stack, never production."""

import http.cookiejar
import json
import os
import re
import time
import urllib.error
import urllib.request
from uuid import uuid4


def main():
    base = "http://127.0.0.1:8100"
    cookies = http.cookiejar.CookieJar()
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cookies))

    def request(path, data=None, status=200, csrf=True):
        headers = {}
        if csrf:
            token = next((cookie.value for cookie in cookies if cookie.name == "csrftoken"), "")
            headers["X-CSRFToken"] = token
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(
            base + path,
            data=json.dumps(data).encode() if data is not None else None,
            headers=headers,
        )
        try:
            response = client.open(req, timeout=20)
        except urllib.error.HTTPError as exc:
            response = exc
        assert response.status == status, (path, response.status)
        return response.read()

    for path in ["/", "/719/"]:
        html = request(path).decode()
        for asset in re.findall(r'(?:src|href)="([^" ]+\.(?:js|css))"', html):
            request(asset)
    request("/health")
    session = json.loads(request("/719/api/session"))
    assert session["authenticated"] is False
    request("/719/api/cases", status=401)
    request("/api/search-runs", status=401)
    request("/719/api/login", {"username": "x", "password": "x"}, status=403, csrf=False)
    request(
        "/719/api/login",
        {"username": "integration-owner", "password": os.environ["GRAPHFLOW_BOOTSTRAP_PASSWORD"]},
    )
    cases = json.loads(request("/719/api/cases"))["items"]
    assert cases
    case = cases[0]["id"]
    request(f"/719/api/cases/{uuid4()}", status=404)
    request(f"/719/api/cases/{case}/graph")
    request(f"/719/api/cases/{case}/history")
    request(f"/719/api/cases/{case}/sync", {})
    for _ in range(30):
        sync = json.loads(request(f"/719/api/cases/{case}/sync"))
        if sync["published"]:
            break
        time.sleep(1)
    assert sync["published"], "Graph worker did not publish case"
    html = request(sync["editor_url"]).decode()
    for asset in re.findall(r'(?:src|href)="([^" ]+\.(?:js|css))"', html):
        request(asset)
    request(f"/719/api/cases/{case}/legacy/api/graph/latest-run")
    request("/719/api/logout", {})
    request(f"/719/api/cases/{case}", status=401)
    print("Unified HTTP smoke passed: modules, assets, login, CSRF, ACL, editor, logout.")


if __name__ == "__main__":
    main()
