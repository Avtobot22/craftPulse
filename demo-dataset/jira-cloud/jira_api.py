"""Read demo data from the dedicated Jira Cloud site."""

import json
import os
import re
from datetime import datetime, timezone
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

SITE = "https://craftpulse-mvp.atlassian.net"
MARKER = "craftPulse demo dataset #99"
PROJECTS = {
    "PA": ("craftPulse Demo A", "A"),
    "PB": ("craftPulse Demo B", "A"),
    "SEC": ("craftPulse Demo Private", "B"),
}


class Mismatch(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, url):
        return None


def read(path, **params):
    auth = os.environ.get("CP92_ATLASSIAN_BASIC")
    if not auth:
        raise Mismatch("CP92_ATLASSIAN_BASIC is absent")
    query = "?" + urlencode(params) if params else ""
    request = Request(
        SITE + "/rest/api/3" + path + query,
        headers={
            "Accept": "application/json",
            "Authorization": "Basic " + auth,
            "Accept-Language": "en-US",
            "X-Force-Accept-Language": "true",
        },
    )
    for attempt in range(3):
        try:
            with build_opener(NoRedirect()).open(request, timeout=25) as response:
                return json.load(response)
        except HTTPError as error:
            delay = error.headers.get("Retry-After", "")
            if (
                error.code == 429
                and attempt < 2
                and delay.isdecimal()
                and len(delay) <= 2
                and int(delay) <= 20
            ):
                sleep(int(delay))
                continue
            raise Mismatch(f"Jira API {path} returned HTTP {error.code}") from None
        except URLError:
            raise Mismatch(f"Network error on Jira API {path}") from None
    raise Mismatch(f"Jira API {path} rate limit persisted")


def authenticate():
    info = read("/serverInfo")
    if info["deploymentType"] != "Cloud" or info["baseUrl"].rstrip("/") != SITE:
        raise Mismatch("unexpected Jira deployment")
    if not read("/myself").get("active"):
        raise Mismatch("Jira operator is inactive")


def second(value):
    iso = re.sub(r"([+-][0-9]{2})([0-9]{2})$", r"\1:\2", value.replace("Z", "+00:00"))
    date = datetime.fromisoformat(iso)
    if date.utcoffset() is None:
        raise Mismatch("Jira returned a timestamp without an offset")
    return date.astimezone(timezone.utc).replace(microsecond=0).isoformat()
