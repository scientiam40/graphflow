"""Small, bounded dependency checks for the authenticated workspace."""

import os
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError, URLError
from urllib.request import urlopen


def probe(url):
    try:
        with urlopen(url, timeout=2) as response:
            return response.status == 200
    except HTTPError:
        return False
    except (URLError, OSError, ValueError):
        return False


def status():
    endpoints = {
        "module719": os.environ.get("SSP_719_URL", "http://127.0.0.1:8000") + "/api/ready",
        "graph": os.environ.get("SSP_GRAPH_HEALTH_URL", "http://module-graph-api:8090/health"),
    }
    with ThreadPoolExecutor(max_workers=2) as executor:
        checks = dict(zip(endpoints, executor.map(probe, endpoints.values()), strict=True))
    return {"mode": os.environ.get("GRAPHFLOW_RUN_MODE", "standard"), **checks}
