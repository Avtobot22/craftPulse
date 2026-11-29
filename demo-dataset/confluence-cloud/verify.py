"""Verify the existing #102 demo pages against their Confluence Cloud manifest."""

import json
import os
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


SITE = "https://craftpulse-mvp.atlassian.net"
MANIFEST = Path(__file__).with_name("manifest.json")


class Mismatch(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, url):
        return None


def path_only(url):
    parts = urlsplit(url)
    if parts.scheme or parts.netloc:
        if (parts.scheme, parts.netloc) != ("https", urlsplit(SITE).netloc):
            raise Mismatch("unexpected API pagination origin")
    if parts.fragment:
        raise Mismatch("unexpected API pagination URL")
    path = parts.path
    if path.startswith("/api/v2/"):
        path = "/wiki" + path
    if not path.startswith(("/wiki/api/v2/", "/wiki/rest/api/")):
        raise Mismatch("unexpected API path")
    return path + ("?" + parts.query if parts.query else "")


def read(auth, url):
    path = path_only(url)
    request = Request(SITE + path, headers={
        "Authorization": "Basic " + auth,
        "Accept": "application/json",
    })
    for attempt in range(3):
        try:
            with build_opener(NoRedirect()).open(request, timeout=25) as response:
                return json.load(response)
        except HTTPError as error:
            delay = error.headers.get("Retry-After", "")
            if error.code == 429 and attempt < 2 and re.fullmatch(r"[0-9]{1,2}", delay) and int(delay) <= 20:
                sleep(int(delay))
                continue
            raise Mismatch(f"{path.split('?')[0]}: HTTP {error.code}") from None
        except (URLError, TimeoutError, ValueError):
            raise Mismatch(f"{path.split('?')[0]}: failed to read JSON") from None


def listed(auth, path):
    seen = set()
    while path:
        path = path_only(path)
        if path in seen:
            raise Mismatch("Confluence repeated its pagination cursor")
        seen.add(path)
        response = read(auth, path)
        yield from response["results"]
        path = response.get("_links", {}).get("next")


def digest(text):
    return sha256(text.encode("utf-8")).hexdigest()


def verify_version(page_id, page, version, expected):
    body = page["body"]["storage"]["value"]
    if (str(page["id"]) != page_id or version["number"] != expected["version"]
            or version["authorId"] != expected["author_id"]
            or version["createdAt"] != expected["created_at"]
            or digest(body) != expected["sha256"]):
        raise Mismatch(f"page {page_id}: version {expected['version']} differs from manifest")
    return body


def verify_marker(body, marker):
    matches = re.findall(marker["pattern"], body)
    if len(matches) != 1 or digest(matches[0]) != marker["value_sha256"]:
        raise Mismatch("synthetic marker missing or changed")
    value = matches[0]
    for part in marker["parts"]:
        text = value[part["offset"]:part["offset"] + part["length"]]
        if not re.fullmatch(part["pattern"], text) or digest(text) != part["sha256"]:
            raise Mismatch("synthetic marker part differs from manifest")


def verify(auth, manifest):
    source = manifest["source"]
    queries = manifest["queries"]
    if manifest["schema_version"] != 1 or source["url"] != SITE + "/wiki":
        raise Mismatch("unexpected Confluence manifest version or URL")
    info = read(auth, queries["system_info"])
    actor = read(auth, queries["current_user"])
    if (info["cloudId"] != source["cloud_id"] or info["edition"] != source["edition"]
            or actor["accountId"] != manifest["collector_account_id"]):
        raise Mismatch("unexpected Confluence tenant, edition or collector identity")

    pages = manifest["pages"]
    expected_counts = {"ORGA": 10, "ORGB": 1}
    if manifest["spaces"].keys() != expected_counts.keys() or Counter(page["space"] for page in pages) != expected_counts:
        raise Mismatch("manifest must identify ten ORGA pages and one ORGB page")
    expected_ids = {page["id"] for page in pages}
    closed = manifest["restricted_page_id"]
    marker = manifest["secret_marker"]
    if len(expected_ids) != len(pages) or closed == marker["page_id"] or not {closed, marker["page_id"]} <= expected_ids:
        raise Mismatch("unexpected manifest page IDs")

    for key, space_id in manifest["spaces"].items():
        listing = {str(page["id"]) for page in listed(auth, queries["space_pages"].format(space_id=space_id))}
        if any(page["id"] not in listing for page in pages if page["space"] == key):
            raise Mismatch(f"space {key}: missing pages in collector inventory")

    version_count = 0
    for page in pages:
        page_id = page["id"]
        current = read(auth, queries["page"].format(page_id=page_id))
        latest = page["versions"][-1]
        if (current["title"] != page["title"] or str(current["spaceId"]) != manifest["spaces"][page["space"]]
                or current.get("parentId") != page["parent_id"]
                or current["version"]["number"] != latest["version"]):
            raise Mismatch(f"page {page_id}: metadata differs from manifest")
        verify_version(page_id, current, current["version"], latest)

        history = list(listed(auth, queries["versions"].format(page_id=page_id)))
        expected = {entry["version"]: entry for entry in page["versions"]}
        if sorted(version["number"] for version in history) != sorted(expected):
            raise Mismatch(f"page {page_id}: version list differs from manifest")
        for version in history:
            body = verify_version(page_id, version["page"], version, expected[version["number"]])
            if page_id == marker["page_id"]:
                verify_marker(body, marker)
            version_count += 1

    restrictions = read(auth, queries["read_restrictions"].format(page_id=closed))["restrictions"]
    groups = sorted(item["name"] for item in restrictions["group"]["results"])
    users = sorted(item["accountId"] for item in restrictions["user"]["results"])
    expected_acl = manifest["read_restrictions"]
    if groups != sorted(expected_acl["groups"]) or users != sorted(expected_acl["account_ids"]):
        raise Mismatch(f"page {closed}: direct read restrictions differ from manifest")
    return {
        "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "observed_build": info["commitHash"],
        "pages": dict(Counter(page["space"] for page in pages)),
        "versions_verified": version_count,
        "restricted_page_id": closed,
        "read_restrictions_verified": True,
        "secret_marker_page_id": marker["page_id"],
        "secret_marker_and_parts_verified": True,
    }


def main():
    auth = os.environ.get("CP102_CONFLUENCE_BASIC")
    if not auth:
        raise Mismatch("CP102_CONFLUENCE_BASIC must contain base64(email:api_token) for the collector")
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    print(json.dumps(verify(auth, manifest), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Mismatch as error:
        sys.exit(str(error))
    except (KeyError, TypeError, ValueError, OSError):
        sys.exit("Unexpected manifest or Confluence response format")
