"""HTTP smoke test against an isolated local Graphflow stack, never production."""

import http.cookiejar
import json
import re
import time
import urllib.error
import urllib.request
from uuid import uuid4


def main():
    base = "http://127.0.0.1:8100"
    cookies = http.cookiejar.CookieJar()
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cookies))

    def request(path, data=None, status=200, csrf=True, method=None, project_header=None):
        headers = {}
        if project_header:
            headers["X-Graphflow-Project"] = project_header
        if csrf:
            token = next((cookie.value for cookie in cookies if cookie.name == "csrftoken"), "")
            headers["X-CSRFToken"] = token
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(
            base + path,
            data=json.dumps(data).encode() if data is not None else None,
            headers=headers,
            method=method,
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
    assert json.loads(request("/api/ssp/auth-config"))["local_admin"]
    request("/719/api/session", status=401)
    me = json.loads(request("/api/ssp/login", {"login": "Админ"}))
    assert me["name"] == "Админ"
    projects = json.loads(request("/api/ssp/projects"))
    project = projects[0]["id"]
    request("/api/ssp/projects/" + project)
    session = json.loads(request("/719/api/session"))
    assert session["authenticated"] and session["username"] == "Админ"
    assert len(session["organizations"]) == 1
    request("/api/search-runs", status=401)
    request("/719/api/cases", {}, status=403, csrf=False)
    cases = json.loads(request("/719/api/cases"))["items"]
    if not cases:
        cases = [
            json.loads(
                request(
                    "/719/api/cases",
                    {
                        "organization_id": session["organizations"][0]["id"],
                        "title": "Проверка интеграции 719",
                        "product": "Тестовый продукт",
                    },
                    status=201,
                )
            )
        ]
    case = cases[0]["id"]
    link = json.loads(
        request(
            f"/api/ssp/projects/{project}/shared719",
            dict(action="link", case_id=case, object_kind="processes", object_id="pr1"),
            method="PUT",
        )
    )
    assert link["items"][0]["case_id"] == case
    same = json.loads(
        request(
            "/api/ssp/projects",
            dict(name="", engagement_name="Второй проект компании", organization_project=project),
            status=201,
        )
    )["id"]
    request("/api/ssp/projects/" + same)
    shared_session = json.loads(request("/719/api/session"))
    assert shared_session["organizations"][0]["id"] == session["organizations"][0]["id"]
    assert shared_session["user_id"] == session["user_id"]
    assert case in {c["id"] for c in json.loads(request("/719/api/cases"))["items"]}
    request("/api/ssp/projects/" + project)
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
    other = json.loads(request("/api/ssp/projects", {"name": "Изоляция 719"}, status=201))["id"]
    request("/api/ssp/projects/" + other)
    assert not json.loads(request("/719/api/cases"))["items"]
    # A second tab keeps its own explicit project even after another tab changed the cookie.
    assert case in {
        c["id"] for c in json.loads(request("/719/api/cases", project_header=project))["items"]
    }
    request(f"/719/api/cases/{case}", status=404)
    request("/api/ssp/projects/" + project)
    request("/api/ssp/logout", {})
    request(f"/719/api/cases/{case}", status=401)
    print(
        "Unified HTTP smoke passed: shared login, same-company projects, verified links, "
        "tab context, CSRF, company isolation, editor, logout."
    )


if __name__ == "__main__":
    main()
