"""Check shared login and concurrent case reads on the local demo; creates no cases."""

import http.cookiejar
import json
import urllib.request
from concurrent.futures import ThreadPoolExecutor

BASE = "http://127.0.0.1:8100"


def main():
    jar = http.cookiejar.CookieJar()
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

    def read(path, payload=None):
        request = urllib.request.Request(
            BASE + path,
            data=json.dumps(payload).encode() if payload is not None else None,
            headers={"Content-Type": "application/json"},
        )
        with client.open(request, timeout=30) as response:
            return json.load(response)

    assert read("/api/ssp/auth-config")["local_admin"], "Only a local demo is allowed"
    assert read("/api/ssp/login", {"login": "Админ"})["name"] == "Админ"
    projects = read("/api/ssp/projects")
    assert projects, "Create a demo project first"
    read("/api/ssp/projects/" + projects[0]["id"])
    assert read("/719/api/session")["authenticated"]
    cases = read("/719/api/cases")["items"]
    assert cases, "Add a clearly labelled educational case before this check"
    cookie = "; ".join(f"{entry.name}={entry.value}" for entry in jar)
    case = cases[0]["id"]
    paths = [
        f"/719/api/cases/{case}" + suffix
        for suffix in ("", "/documents", "/history", "/products", "/process", "/forms")
    ] * 4

    def concurrent_read(path):
        request = urllib.request.Request(BASE + path, headers={"Cookie": cookie})
        with urllib.request.urlopen(request, timeout=30) as response:
            json.load(response)
            return response.status

    with ThreadPoolExecutor(max_workers=8) as pool:
        statuses = list(pool.map(concurrent_read, paths))
    assert all(status == 200 for status in statuses)
    print(f"Shared login and {len(statuses)} concurrent case reads: OK")
    print(json.dumps(read("/api/ssp/system-status")))


if __name__ == "__main__":
    main()
