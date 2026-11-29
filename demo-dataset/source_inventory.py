"""Read fixture inventories without retaining API payloads or credentials."""

from datetime import datetime, timezone
from hashlib import sha256
import os
from pathlib import Path
import re
import sys
from urllib.parse import parse_qs, quote, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deploy/stand/snapshot"))
from stand_sources import Client, StandError, fingerprint, github, read_json, require


ROOT = Path(__file__).resolve().parents[1]
STAND = read_json(ROOT / "deploy/stand/snapshot/sources.json")
JENKINS = read_json(ROOT / "deploy/jenkins/instance.json")["url"]
JIRA_PROJECTS = read_json(ROOT / "demo-dataset/jira-cloud/stand.json")["project_ids"]
JIRA_HISTORY_PAGE_SIZE = 10
PAGE_SIZE = 100
PAGE_LIMIT = 1000


def utc(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    require(parsed.tzinfo is not None, "source returned time without offset")
    return parsed.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def millis(value):
    return datetime.fromtimestamp(value / 1000, timezone.utc).isoformat(
        timespec="seconds").replace("+00:00", "Z")


def insert(rows, key, value):
    key = str(key)
    require(key and key not in rows, "source returned a duplicate or empty native ID")
    rows[key] = value


def object_row(url, *, key=None, at=None, sha=None, **fields):
    return {"url": url, "key": key, "event_time": utc(at) if at else None, "sha": sha, **fields}


def list_pages(client, path, **query):
    for page in range(1, PAGE_LIMIT + 1):
        rows = client.get(path, query={**query, "per_page": PAGE_SIZE, "page": page})
        yield from rows
        if len(rows) < PAGE_SIZE:
            return
    raise StandError("incomplete GitLab inventory")


def offset_pages(client, path, collection, *, dc=False, page_size=PAGE_SIZE, **query):
    offset, total = 0, None
    for _ in range(PAGE_LIMIT):
        paging = {"start": offset, "limit": page_size} if dc else {
            "startAt": offset, "maxResults": page_size}
        data = client.get(path, query={**query, **paging})
        rows = data[collection]
        size = len(rows)
        yield from rows
        if dc:
            require(data["start"] == offset and data["size"] == size, "invalid Confluence DC page")
            finished = not data["_links"].get("next")
        else:
            total = data["total"] if total is None else total
            require(data["startAt"] == offset and data["total"] == total
                    and size <= page_size and offset + size <= total,
                    "invalid or changing Jira page")
            finished = offset + size == total
        if finished:
            return
        require(size > 0, "empty non-final page")
        if dc:
            next_url = urlsplit(data["_links"]["next"])
            require(next_url.path in (path, urlsplit(client.url).path + path)
                    and parse_qs(next_url.query).get("start") == [str(offset + size)],
                    "invalid Confluence DC next offset")
        offset += size
    raise StandError("incomplete offset inventory")


def jira(client):
    client.headers.update({"Accept-Language": "en-US", "X-Force-Accept-Language": "true"})
    output = {}
    for project, identifier in sorted(JIRA_PROJECTS.items()):
        require(client.get("/rest/api/3/project/" + project)["id"] == identifier,
                "Jira fixture project ID differs")
        tasks, epics = {}, {}
        query = {"jql": f"project = {project} ORDER BY key", "maxResults": 100,
                 "fields": "created,status,resolution,issuetype,summary"}
        seen = set()
        for _ in range(PAGE_LIMIT):
            page = client.get("/rest/api/3/search/jql", query=query)
            for issue in page["issues"]:
                native, key, fields = issue["id"], issue["key"], issue["fields"]
                require(str(native).isdecimal() and re.fullmatch(project + r"-[0-9]+", key),
                        "unexpected Jira issue ID or key")
                root = "/rest/api/3/issue/" + native
                events = {f"{native}/created": {"event_time": utc(fields["created"])}}
                for row in offset_pages(client, root + "/changelog", "values",
                                        page_size=JIRA_HISTORY_PAGE_SIZE):
                    for item in row["items"]:
                        name = item["field"].casefold()
                        field = name if name in {"status", "resolution", "assignee", "type"} else (
                            item.get("fieldId") or item["field"])
                        insert(events, str(row["id"]) + "/" + field, {
                            "event_time": utc(row["created"]),
                            "change_sha256": fingerprint(item),
                            "author_sha256": fingerprint((row.get("author") or {}).get("accountId")),
                        })
                for comment in offset_pages(client, root + "/comment", "comments"):
                    insert(events, comment["id"], {"event_time": utc(comment["created"]),
                                                   "body_sha256": fingerprint(comment["body"]),
                                                   "author_sha256": fingerprint(comment["author"]["accountId"])})
                target = epics if fields["issuetype"]["name"] == "Epic" else tasks
                insert(target, native, object_row(
                    client.url + "/browse/" + key, key=key, at=fields["created"],
                    status=fields["status"]["id"], resolution=(fields["resolution"] or {}).get("id"),
                    summary_sha256=fingerprint(fields["summary"]), events=events))
            if page["isLast"]:
                break
            cursor = page["nextPageToken"]
            require(cursor and cursor not in seen, "Jira repeated a pagination cursor")
            seen.add(cursor)
            query["nextPageToken"] = cursor
        else:
            raise StandError("incomplete Jira fixture inventory")
        output[project] = {"task": tasks, "epic": epics}
    return output


def gitlab(client, projects):
    output = {}
    for identifier, ref in projects.items():
        root = "/api/v4/projects/" + identifier
        project = client.get(root)
        require(str(project["id"]) == identifier, "GitLab project ID differs")
        url = client.url + "/" + project["path_with_namespace"]
        head = client.get(root + "/repository/commits/" + quote(ref, safe=""))["id"]
        mrs, runs, documents = {}, {}, {}
        for mr in list_pages(client, root + "/merge_requests", scope="all"):
            iid = str(mr["iid"])
            endpoint = root + "/merge_requests/" + iid
            events = {}
            for suffix in ("notes", "resource_state_events"):
                for event in list_pages(client, endpoint + "/" + suffix):
                    insert(events, suffix + "/" + str(event["id"]), {
                        "event_time": utc(event["created_at"]),
                        "value_sha256": fingerprint(event.get("body", event.get("state"))),
                    })
            insert(mrs, iid, object_row(
                url + "/-/merge_requests/" + iid, key=iid, at=mr["created_at"],
                sha=mr["sha"], id=str(mr["id"]), state=mr["state"], events=events))
        for run in list_pages(client, root + "/pipelines"):
            native = str(run["id"])
            endpoint = root + "/pipelines/" + native
            build = client.get(endpoint)
            jobs = {}
            for job in list_pages(client, endpoint + "/jobs", include_retried="true"):
                insert(jobs, job["id"], {"status": job["status"], "event_time": utc(job["created_at"]),
                                        "started_at": utc(job["started_at"]) if job["started_at"] else None,
                                        "finished_at": utc(job["finished_at"]) if job["finished_at"] else None})
            insert(runs, native, object_row(
                url + "/-/pipelines/" + native, at=build["created_at"], sha=build["sha"],
                status=build["status"], jobs=jobs))
        for entry in list_pages(client, root + "/repository/tree", ref=head, recursive="true"):
            path = entry["path"]
            if entry["type"] == "blob" and documentation(path):
                insert(documents, path, object_row(
                    f"{url}/-/blob/{head}/{quote(path)}", key=path, sha=entry["id"], revision=head))
        output[identifier] = {"merge_request": mrs, "ci_run": runs, "git_document": documents}
    return output


def documentation(path):
    return path.lower().endswith((".md", ".markdown", ".rst", ".adoc", ".txt"))


def github_inventory(api, repositories):
    github.binding(api)
    output = {}
    for name, ref in repositories.items():
        repo = github.snapshot_repo(api, name)
        require(ref in repo["branches"], "GitHub dataset branch is missing")
        head = repo["branches"][ref]
        root = f"repos/{github.ORGANIZATION}/{name}"
        url = f"https://github.com/{github.ORGANIZATION}/{name}"
        mrs, runs, documents = {}, {}, {}
        for pull in repo["pulls"]:
            number = str(pull["number"])
            events = {}
            for suffix, at in (("issues/{}/comments", "created_at"),
                               ("pulls/{}/reviews", "submitted_at"),
                               ("pulls/{}/comments", "created_at")):
                path = suffix.format(number)
                for row in api.pages(f"{root}/{path}"):
                    insert(events, path + "/" + str(row["id"]), {
                        "event_time": utc(row[at]) if row.get(at) else None,
                        "value_sha256": fingerprint([row.get("body"), row.get("state"), row.get("commit_id")]),
                    })
            insert(mrs, number, object_row(
                url + "/pull/" + number, key=number, at=pull["created_at"], sha=pull["head"]["sha"],
                id=str(pull["id"]), state=pull["state"], merged=pull["merged"], draft=pull["draft"],
                reviewers=pull["reviewers"], teams=pull["teams"], events=events))
        for run in api.pages(root + "/actions/runs", "workflow_runs"):
            native = str(run["id"])
            jobs = {}
            for job in api.pages(f"{root}/actions/runs/{native}/jobs?filter=all", "jobs"):
                insert(jobs, job["id"], {"status": job["status"], "conclusion": job["conclusion"],
                                         "started_at": utc(job["started_at"]) if job["started_at"] else None,
                                         "completed_at": utc(job["completed_at"]) if job["completed_at"] else None})
            insert(runs, native, object_row(
                url + "/actions/runs/" + native, at=run["created_at"], sha=run["head_sha"],
                status=run["status"], conclusion=run["conclusion"], attempt=run["run_attempt"], jobs=jobs))
        tree = api.request("GET", root + f"/git/trees/{head}?recursive=1")
        require(not tree["truncated"], "GitHub document tree is truncated")
        for entry in tree["tree"]:
            path = entry["path"]
            if entry["type"] == "blob" and documentation(path):
                insert(documents, path, object_row(
                    f"{url}/blob/{head}/{quote(path)}", key=path, sha=entry["sha"], revision=head,
                    native_ns=str(repo["id"])))
        output[name] = {"merge_request": mrs, "ci_run": runs, "git_document": documents}
    return output


def jenkins(client, names):
    output = {}
    for job in names:
        url = "/".join("job/" + quote(part, safe="") for part in job.split("/"))
        root = "/" + url
        data = client.get(root + "/api/json", query={"tree": "fullName,allBuilds[number]"})
        require(data["fullName"] == job, "Jenkins job name differs")
        builds = {}
        for ref in data["allBuilds"]:
            number = ref["number"]
            path = f"{root}/{number}"
            row = client.get(path + "/api/json", query={
                "tree": "number,timestamp,duration,result,building,actions[lastBuiltRevision[SHA1]],artifacts[relativePath]"
            })
            require(row["number"] == number and not row["building"], "Jenkins build changed or is running")
            revisions = {item["lastBuiltRevision"]["SHA1"] for item in row["actions"]
                         if item.get("lastBuiltRevision")}
            require(len(revisions) <= 1, "Jenkins checkout SHA is ambiguous")
            events = {}
            if any(a["relativePath"] == "execution-manifest.json" for a in row["artifacts"]):
                meta = client.get(path + "/artifact/execution-manifest.json")
                require(meta["job"] == job and meta["build_number"] == number, "Jenkins manifest identity differs")
                revisions.add(meta["sha"])
                require(len(revisions) == 1, "Jenkins manifest SHA differs from checkout")
                for step in meta["steps"]:
                    key = step["dataset_attempt_id"]
                    insert(events, key, {"started_at": utc(step["started_at"]),
                                         "finished_at": utc(step["finished_at"]),
                                         "outcome": step["outcome"]})
            insert(builds, number, object_row(
                client.url + path + "/", at=millis(row["timestamp"]), sha=next(iter(revisions), None),
                result=row["result"], duration_ms=row["duration"], events=events))
        output[job] = {"ci_run": builds}
    return output


def confluence_dc(client, spaces):
    output = {}
    for space in spaces:
        pages = {}
        for page in offset_pages(client, "/rest/api/content", "results", dc=True, spaceKey=space,
                                 type="page", status="current", expand="body.storage,version,space"):
            native = page["id"]
            require(str(native).isdecimal() and page["space"]["key"] == space, "unexpected DC page or space")
            versions = {}
            path = f"/rest/api/content/{native}/version"
            for item in offset_pages(client, path, "results", dc=True):
                insert(versions, item["number"], {"event_time": utc(item["when"])})
            version = page["version"]
            insert(pages, native, object_row(
                f"{client.url}/pages/viewpage.action?pageId={native}", key=native, at=version["when"],
                number=version["number"], events=versions, title_sha256=fingerprint(page["title"]),
                sha=sha256(page["body"]["storage"]["value"].encode()).hexdigest()))
        output[space] = {"wiki_document": pages}
    return output


def trusted_dc_url(value):
    parsed = urlsplit(value)
    require(parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password
            and not parsed.query and not parsed.fragment and not value.endswith("/"),
            "Confluence DC URL must be HTTPS with no credentials, query, fragment or trailing slash")
    return value


def collectors(scopes):
    """Use stand-bound credentials and a locally trusted DC URL, never a manifest URL."""
    require(set(scopes) == {"gitlab", "github", "jenkins", "confluence_dc"}, "unexpected source scope keys")
    require(scopes["gitlab"] and set(scopes["gitlab"]) <= set(map(str, STAND["gitlab"]["projects"])),
            "GitLab scopes must be fixture project IDs")
    require(scopes["github"] and set(scopes["github"]) <= github.REPOSITORIES.keys(),
            "GitHub scopes must be fixture repositories")
    require(scopes["jenkins"] and len(scopes["jenkins"]) == len(set(scopes["jenkins"]))
            and all(re.fullmatch(r"[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*", job) for job in scopes["jenkins"]),
            "invalid Jenkins fixture scopes")
    dc = scopes["confluence_dc"]
    require(dc["spaces"] and len(dc["spaces"]) == len(set(dc["spaces"]))
            and all(re.fullmatch(r"[a-zA-Z0-9_-]+", space) for space in dc["spaces"]),
            "invalid Confluence DC fixture spaces")
    dc_url = trusted_dc_url(dc["url"])
    return {
        "jira_cloud": lambda: jira(Client("jira", STAND["jira"]["url"], "CP92_ATLASSIAN_BASIC", prefix="Basic ")),
        "gitlab": lambda: gitlab(Client("gitlab", STAND["gitlab"]["url"], "CP92_GITLAB_TOKEN",
                                        header="PRIVATE-TOKEN"), scopes["gitlab"]),
        "github": lambda: github_inventory(github.API(os.environ.get("GITHUB_READ_TOKEN", "")), scopes["github"]),
        "jenkins": lambda: jenkins(Client("jenkins", JENKINS, "CP92_JENKINS_BASIC", prefix="Basic "), scopes["jenkins"]),
        "confluence_dc": lambda: confluence_dc(Client("confluence_dc", dc_url, "CP107_DC_TOKEN", prefix="Bearer "),
                                               dc["spaces"]),
    }
