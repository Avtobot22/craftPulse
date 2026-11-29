"""Prepare the demo's Jira external JSON import and verify the result through REST v3."""

import argparse
import json
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path

from jira_api import MARKER, PROJECTS, SITE, Mismatch, authenticate, read, second

BASE_LABEL = "craftpulse-demo-99"
PROJECT_COUNTS = {"PA": (40, 400), "PB": (40, 400), "SEC": (1, 10)}
CLOUD_ID = "c03cf9de-d764-469d-963e-4632d196bef9"
PAGE_SIZE = 10
LINK_TYPES = {"blocks": "Blocks", "relates": "Relates", "duplicates": "Duplicate"}


def load(path):
    return json.loads(path.read_text())


def save(path, value):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write("\n")


def model_accounts(path):
    accounts = load(path)
    if not isinstance(accounts, dict) or len(accounts) != 6:
        raise Mismatch(
            "account manifest must identify the five authors of A and one of B"
        )
    if not all(
        isinstance(value, str) and value and value != "unknown"
        for value in accounts.values()
    ):
        raise Mismatch("account manifest must use real account IDs")
    if len(set(accounts.values())) != 6:
        raise Mismatch("duplicate Jira account IDs in the account manifest")
    return accounts


def dataset_tasks(model):
    keys = {
        p["id"]: p["key"]
        for p in model["projects"]
        if p["instance_id"] == "jira-cloud-1"
    }
    if set(keys.values()) != PROJECT_COUNTS.keys():
        raise Mismatch("model does not contain the three Jira projects")
    projects = {key: [] for key in keys.values()}
    for task in model["tasks"]:
        key = keys.get(task["project_id"])
        if key:
            projects[key].append(task)
    for key, tasks in projects.items():
        counts = len(tasks), sum(len(task["events"]) for task in tasks)
        if counts != PROJECT_COUNTS[key]:
            raise Mismatch(f"{key} has unexpected model size: {counts}")
        tasks.sort(key=lambda task: int(task["key"].split("-")[1]))
    return projects


def jira_stamp(event):
    instant = datetime.fromisoformat(event["event_time"]["utc"].replace("Z", "+00:00"))
    return instant.strftime("%Y-%m-%dT%H:%M:%S.000+0000")


def field_value(field, value, config, accounts):
    if not value:
        return None, None
    if field == "status":
        return config["statuses"][value], value
    if field == "resolution":
        return config["resolutions"][value], value
    if field == "assignee":
        return accounts[value], None
    if field == "flagged":
        return config["flagged_option"], value
    if field in ("size", "team"):
        return None, value
    if field == "type":
        return config["types"][value], value
    raise Mismatch(f"Unsupported model field {field}")


def history_item(event, config, accounts):
    field = event["field"]
    display = config["fields"][field]["name"] if field in config["fields"] else field
    before, before_text = field_value(field, event["from"], config, accounts)
    after, after_text = field_value(field, event["to"], config, accounts)
    return {
        "field": display,
        "fieldType": "custom" if field in config["fields"] else "jira",
        "from": before,
        "fromString": before_text,
        "to": after,
        "toString": after_text,
    }


def label(value):
    return "cp99-" + value.lower()


def build_issue(task, config, accounts):
    first, *events = task["events"]
    if first["kind"] != "created":
        raise Mismatch(f"{task['key']} lacks its creation event")
    state = first["initial"].copy()
    history, comments = [], []
    for event in events:
        at = jira_stamp(event)
        who = accounts[event["author_id"]]
        if event["kind"] == "field_change":
            history.append(
                {
                    "author": who,
                    "created": at,
                    "items": [history_item(event, config, accounts)],
                }
            )
            state[event["field"]] = event["to"]
        elif event["kind"] == "comment":
            comments.append({"author": who, "created": at, "body": event["body"]})
        else:
            raise Mismatch(f"Unknown event kind in {task['key']}")
    custom = [
        {
            "fieldName": config["fields"][field]["name"],
            "fieldType": config["fields"][field]["type"],
            "value": [state[field]] if field == "flagged" else state[field],
        }
        for field in ("size", "team", "flagged")
        if state.get(field)
    ]
    issue = {
        "issueType": state["type"],
        "status": state["status"],
        "summary": task["summary"],
        "reporter": accounts[first["author_id"]],
        "created": jira_stamp(first),
        "updated": jira_stamp(task["events"][-1]),
        "labels": [BASE_LABEL, label(task["key"])],
        "history": history,
        "comments": comments,
        "customFieldValues": custom,
    }
    if state.get("resolution"):
        issue["resolution"] = state["resolution"]
    if state.get("assignee"):
        issue["assignee"] = accounts[state["assignee"]]
    return issue


def model_projects(model):
    return {p["key"]: p for p in model["projects"] if p["key"] in PROJECTS}


def prepare_payload(model, config, accounts):
    models = model_projects(model)
    projects = dataset_tasks(model)
    native = {}
    epics = {}
    counter = 1
    output = []
    for key, tasks in projects.items():
        issues = []
        for task in tasks:
            issue = build_issue(task, config, accounts)
            issue["externalId"] = str(counter)
            native[task["id"]] = issue["externalId"]
            issues.append(issue)
            counter += 1
        for epic in models[key]["epics"]:
            epic_id = str(counter)
            epics[epic["key"]] = epic_id
            issues.append(
                {
                    "externalId": epic_id,
                    "issueType": "Epic",
                    "status": "Backlog",
                    "summary": epic["summary"],
                    "labels": [BASE_LABEL, label(epic["key"])],
                    "created": jira_stamp(tasks[0]["events"][0]),
                    "reporter": accounts[tasks[0]["events"][0]["author_id"]],
                }
            )
            counter += 1
        output.append(
            {"key": key, "name": PROJECTS[key][0], "type": "software", "issues": issues}
        )
    links = []
    for tasks in projects.values():
        for task in tasks:
            for link in task["links"]:
                links.append(
                    {
                        "name": LINK_TYPES[link["kind"]],
                        "sourceId": native[task["id"]],
                        "destinationId": native[link["task_id"]],
                    }
                )
            if task["epic"]:
                links.append(
                    {
                        "name": "Epic-Story Link",
                        "sourceId": epics[task["epic"]],
                        "destinationId": native[task["id"]],
                    }
                )
    return {
        "users": [{"name": account} for account in sorted(accounts.values())],
        "projects": output,
        "links": links,
    }


def jql(key, tasks_only=False):
    scope = f'project = "{key}"'
    if tasks_only:
        scope += " AND issuetype IN (Story, Bug, Task)"
    return scope + " ORDER BY id ASC"


def issues_in(key, fields="id", tasks_only=False):
    tokens = set()
    seen = set()
    token = None
    result, pages = [], []
    while True:
        params = {
            "jql": jql(key, tasks_only),
            "maxResults": PAGE_SIZE,
            "fields": fields,
        }
        if token:
            params["nextPageToken"] = token
        page = read("/search/jql", **params)
        batch = page["issues"]
        for row in batch:
            if row["id"] in seen or not row["id"].isdigit():
                raise Mismatch(f"{key} returned a duplicate or invalid issue ID")
            seen.add(row["id"])
        result.extend(batch)
        pages.append(len(batch))
        if page.get("isLast") is True:
            return result, pages
        token = page.get("nextPageToken")
        if not token or token in tokens or not batch:
            raise Mismatch(f"{key} returned an incomplete search page")
        tokens.add(token)


def assert_projects(config, empty=False):
    if config["project_ids"].keys() != PROJECTS.keys():
        raise Mismatch("config must describe exactly the three demo projects")
    for key, identity in config["project_ids"].items():
        project = read("/project/" + key)
        if project["id"] != identity or project.get("description") != MARKER:
            raise Mismatch(f"Jira returned the wrong project {key}")
        scheme = read(f"/project/{key}/permissionscheme")
        if scheme["name"] != "craftPulse #99 org " + PROJECTS[key][1]:
            raise Mismatch(f"Jira returned an unexpected permission scheme for {key}")
        if empty and issues_in(key)[0]:
            raise Mismatch(
                f"{key} already has data. Export for import stopped to prevent duplicates."
            )


def changes_and_comments(path, endpoint, collection):
    offset, total, sizes = 0, None, []
    rows, seen = [], set()
    while True:
        page = read(path + endpoint, startAt=offset, maxResults=PAGE_SIZE)
        batch = page[collection]
        if total is None:
            total = page["total"]
        if (
            page["startAt"] != offset
            or page["total"] != total
            or offset + len(batch) > total
            or len(batch) > PAGE_SIZE
        ):
            raise Mismatch(f"inconsistent pagination on {path}{endpoint}")
        for row in batch:
            if row["id"] in seen:
                raise Mismatch(f"duplicate Jira history ID on {path}{endpoint}")
            seen.add(row["id"])
        rows.extend(batch)
        sizes.append(len(batch))
        offset += len(batch)
        if offset == total:
            return rows, sizes
        if not batch:
            raise Mismatch(f"incomplete Jira history on {path}{endpoint}")


def instant(value):
    return second(value).replace("+00:00", "Z")


def text_nodes(doc):
    if isinstance(doc, str):
        return doc
    if doc.get("type") == "text":
        return doc["text"]
    separator = "\n" if doc.get("type") == "doc" else ""
    return separator.join(text_nodes(child) for child in doc.get("content", []))


def author_outcome(actual, expected):
    if (actual or {}).get("accountId") == expected:
        return "exact"
    if (actual or {}).get("accountId") == "unknown" and (actual or {}).get(
        "accountType"
    ) == "unknown":
        return "unknown"
    return "unexpected"


def verify_issue(issue, task, config, accounts, operator, accept_reporter):
    path = "/issue/" + issue["id"]
    fields = issue["fields"]
    expected = build_issue(task, config, accounts)
    changes, history_pages = changes_and_comments(path, "/changelog", "values")
    comments, comment_pages = changes_and_comments(path, "/comment", "comments")
    created, *rest = task["events"]
    differences = []
    events = []
    observed = (
        datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    )
    reporter_result = author_outcome(fields.get("reporter"), expected["reporter"])
    creator = (fields.get("creator") or {}).get("accountId")
    creator_result = (
        "exact"
        if creator == expected["reporter"]
        else ("import_operator" if creator == operator else "unexpected")
    )
    creation = binding(created, issue["id"] + "/created", observed, reporter_result)
    creation["author_field"] = "reporter"
    creation["native_creator_result"] = creator_result
    events.append(creation)
    if creator_result != "exact" and (
        not accept_reporter or creator_result != "import_operator"
    ):
        differences.append("creation author differs in Jira Creator")
    if instant(fields["created"]) != created["event_time"]["utc"]:
        differences.append("created")
    if (
        fields["summary"] != expected["summary"]
        or fields["issuetype"]["name"] != expected["issueType"]
    ):
        differences.append("summary or issue type")
    if fields["status"]["id"] != config["statuses"][expected["status"]]:
        differences.append("current status")
    if (fields.get("resolution") or {}).get("id") != config["resolutions"].get(
        expected.get("resolution")
    ):
        differences.append("current resolution")
    if (fields.get("assignee") or {}).get("accountId") != expected.get("assignee"):
        differences.append("current assignee")
    if reporter_result != "exact":
        differences.append("current reporter")
    custom = {
        item["fieldName"]: item["value"] for item in expected["customFieldValues"]
    }
    for field, definition in config["fields"].items():
        expected_value = custom.get(definition["name"])
        actual = fields.get(definition["id"])
        if field == "flagged":
            actual = [value["value"] for value in (actual or [])] or None
        if actual != expected_value:
            differences.append(f"current {field}")
    ids = {v["name"].casefold(): v["id"] for v in config["fields"].values()}
    ids.update({name: name for name in ("status", "resolution", "assignee", "type")})
    native = {}
    structural = []
    for row in changes:
        for item in row["items"]:
            name = item["field"].casefold()
            at = instant(row["created"])
            if name in {"link", "issueparentassociation"}:
                structural.append(
                    {
                        "changelog_id": row["id"],
                        "event_time": at,
                        "field": item["field"],
                    }
                )
                continue
            field = ids.get(name, item.get("fieldId"))
            index = at, field
            if index in native:
                differences.append("ambiguous history item")
            native[index] = row, item
    expected_field_events = [e for e in rest if e["kind"] == "field_change"]
    if len(native) != len(expected_field_events):
        differences.append(
            f"field history count {len(native)}/{len(expected_field_events)}"
        )
    for event in expected_field_events:
        expected_item = history_item(event, config, accounts)
        field_id = ids[expected_item["field"].casefold()]
        pair = native.get((event["event_time"]["utc"], field_id))
        if not pair:
            differences.append(event["id"] + " missing field change")
            continue
        row, item = pair
        for name in ("from", "to"):
            wanted = expected_item[name]
            actual = item.get(name)
            if wanted is None and event["field"] in ("size", "team"):
                wanted, actual = (
                    expected_item[name + "String"],
                    item.get(name + "String"),
                )
            if wanted != actual:
                differences.append(event["id"] + f" unexpected {name}")
        events.append(
            binding(
                event,
                row["id"] + "/" + field_id,
                observed,
                author_outcome(row.get("author"), accounts[event["author_id"]]),
            )
        )
    comment_events = [e for e in rest if e["kind"] == "comment"]
    comment_bindings = {
        (instant(x["created"]), text_nodes(x["body"])): x for x in comments
    }
    if len(comment_bindings) != len(comment_events) or len(comments) != len(
        comment_events
    ):
        differences.append(f"comment count {len(comments)}/{len(comment_events)}")
    for event in comment_events:
        comment = comment_bindings.get((event["event_time"]["utc"], event["body"]))
        if not comment:
            differences.append(event["id"] + " missing comment")
            continue
        outcome = author_outcome(comment.get("author"), accounts[event["author_id"]])
        if outcome != "exact":
            differences.append(event["id"] + " unexpected comment author")
        events.append(binding(event, comment["id"], observed, outcome))
    if (
        any(e["author_result"] == "unexpected" for e in events)
        or events[0]["author_result"] != "exact"
    ):
        differences.append("unexpected author attribution")
    key = issue.get("key") or read(path, fields="id")["key"]
    return {
        "dataset_id": task["id"],
        "dataset_key": task["key"],
        "id": issue["id"],
        "key": key,
        "history_pages": history_pages,
        "comment_pages": comment_pages,
        "events": events,
        "jira_generated_history": structural,
        "mismatches": differences,
    }


def binding(event, native_id, observed, author):
    return {
        "dataset_id": event["id"],
        "native_id": native_id,
        "event_time": event["event_time"],
        "observed_time": {"utc": observed, "original_offset": "+00:00"},
        "model_observed_time": event["observed_time"],
        "author_result": author,
    }


def verify_dataset(model, config, accounts, accept_reporter):
    assert_projects(config)
    projects = dataset_tasks(model)
    server = read("/serverInfo")
    operator = read("/myself")["accountId"]
    lower = min(
        e["event_time"]["utc"]
        for tasks in projects.values()
        for t in tasks
        for e in t["events"]
    )
    manifest = {
        "source_url": SITE,
        "cloud_id": CLOUD_ID,
        "edition": server["deploymentType"],
        "version": server["version"],
        "build_number": server["buildNumber"],
        "page_size": PAGE_SIZE,
        "method": "Jira legacy external JSON import",
        "backfill": {"from": lower, "to": model["as_of"]},
        "accepted_discrepancy": "Jira supplies accountId=unknown and accountType=unknown for imported changelog authors",
        "creation_author_field": "reporter",
        "allow_import_operator_as_native_creator": accept_reporter,
        "projects": [],
    }
    fields = (
        "summary,issuetype,status,resolution,labels,created,creator,reporter,assignee,parent,issuelinks,"
        + ",".join(f["id"] for f in config["fields"].values())
    )
    rows_by_project = {}
    results_by_dataset_id = {}
    source_identities = {}
    for key, tasks in projects.items():
        inventory, all_pages = issues_in(key, "labels,issuetype")
        epics = model_projects(model)[key]["epics"]
        if len(inventory) != len(tasks) + len(epics):
            raise Mismatch(
                f"{key} has {len(inventory)} issues including epics, expected {len(tasks) + len(epics)}"
            )
        for epic in epics:
            matches = [
                r["id"]
                for r in inventory
                if r["fields"]["issuetype"]["name"] == "Epic"
                and label(epic["key"]) in r["fields"]["labels"]
            ]
            if len(matches) != 1:
                raise Mismatch(f"{key} missing or duplicate epic {epic['key']}")
            source_identities[epic["key"]] = matches[0]
        rows, pages = issues_in(key, fields, tasks_only=True)
        if len(rows) != len(tasks):
            raise Mismatch(f"{key} has {len(rows)} tasks, expected {len(tasks)}")
        by_label = {}
        expected_labels = {label(task["key"]) for task in tasks}
        for row in rows:
            labels = expected_labels.intersection(row["fields"]["labels"])
            for found in labels:
                if found in by_label:
                    raise Mismatch(f"duplicate imported task {found}")
                by_label[found] = row
        if set(by_label) != expected_labels:
            raise Mismatch(
                f"{key} only found {len(by_label)} of {len(tasks)} dataset tasks"
            )
        with ThreadPoolExecutor(max_workers=6) as pool:
            jobs = [
                pool.submit(
                    verify_issue,
                    by_label[label(t["key"])],
                    t,
                    config,
                    accounts,
                    operator,
                    accept_reporter,
                )
                for t in tasks
            ]
            results = [job.result() for job in jobs]
        rows_by_project[key] = by_label
        source_identities.update({item["dataset_id"]: item["id"] for item in results})
        results_by_dataset_id.update({item["dataset_id"]: item for item in results})
        count = sum(len(item["events"]) for item in results)
        print(f"{key}: {len(results)} tasks, {count} matched events", flush=True)
        manifest["projects"].append(
            {
                "key": key,
                "id": config["project_ids"][key],
                "jql": jql(key, True),
                "issue_page_sizes": pages,
                "project_inventory_jql": jql(key),
                "project_inventory_page_sizes": all_pages,
                "issues": results,
                "matched_event_count": count,
            }
        )
    for key, tasks in projects.items():
        for task in tasks:
            result = results_by_dataset_id[task["id"]]
            fields = rows_by_project[key][label(task["key"])]["fields"]
            actual_parent = (fields.get("parent") or {}).get("id")
            if actual_parent != source_identities.get(task["epic"]):
                result["mismatches"].append("epic parent")
            links = {
                ((link.get("outwardIssue") or {}).get("id"), link["type"]["name"])
                for link in fields.get("issuelinks", [])
            }
            for link in task["links"]:
                if (
                    source_identities[link["task_id"]],
                    LINK_TYPES[link["kind"]],
                ) not in links:
                    result["mismatches"].append("missing link " + link["kind"])
    failures = [i for p in manifest["projects"] for i in p["issues"] if i["mismatches"]]
    manifest["status"] = "mismatch" if failures else "verified"
    return manifest


def source_parts(directory, evidence_path, result, model, config_path):
    if result["status"] != "verified":
        raise Mismatch("Source parts require a verified Jira export")
    if directory.resolve() != evidence_path.parent.resolve():
        raise Mismatch("Source parts must be written next to Jira verification evidence")
    projects = model_projects(model)
    empty_hash = sha256(b"").hexdigest()
    hashes = {"rules": empty_hash, "config": sha256(config_path.read_bytes()).hexdigest(), "db": empty_hash}
    cleaned = {evidence_path.name: sha256(evidence_path.read_bytes()).hexdigest()}
    sources = {}
    for project in result["projects"]:
        key = project["key"]
        organization = projects[key]["organization_id"]
        instance = projects[key]["instance_id"]
        part = sources.setdefault(organization, {
            "schema_version": "1", "organization_id": organization, "instance_id": instance,
            "source_url": result["source_url"], "edition": result["edition"], "version": result["version"],
            "queries": [], "scopes": [], "backfill": model["period"], "as_of": model["as_of"],
            "completeness": "complete", "pages": [], "objects": [], "hashes": hashes,
            "versions": {"mapping": "1", "calculation": "1", "parser": "jira-demo-v1", "tool": "jira-demo-v1"},
            "cleaned_files": cleaned, "expected_files": [],
        })
        part["scopes"].append(key)
        for query, sizes in ((project["jql"], project["issue_page_sizes"]),
                             (project["project_inventory_jql"], project["project_inventory_page_sizes"])):
            part["queries"].append(query)
            for size in sizes:
                part["pages"].append({"query": query, "cursor": "", "next_cursor": "", "count": size,
                                      "complete": True})
        for issue in project["issues"]:
            created = issue["events"][0]
            identity = {"organization_id": organization, "instance_id": instance}
            part["objects"].append({
                "dataset_id": issue["dataset_id"], "identity": {
                    **identity, "object_kind": "task", "native_ns": "", "native_id": issue["id"]},
                "sha": "", "event_time": created["event_time"],
                "observed_time": created["model_observed_time"] or created["event_time"],
            })
            for event in issue["events"]:
                part["objects"].append({
                    "dataset_id": event["dataset_id"], "identity": {
                        **identity, "object_kind": "task_event", "native_ns": issue["id"],
                        "native_id": event["native_id"]},
                    "sha": "", "event_time": event["event_time"],
                    "observed_time": event["model_observed_time"] or event["event_time"],
                })
    paths = [(directory / f"jira-{organization}.json", part) for organization, part in sources.items()]
    if any(path.exists() for path, _ in paths):
        raise Mismatch("Source part output already exists")
    for path, part in paths:
        save(path, part)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("prepare", "verify"))
    parser.add_argument("--tasks", type=Path, default=Path("tasks.json"))
    parser.add_argument("--config", type=Path, default=Path("demo-jira-config.json"))
    parser.add_argument("--accounts", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--source-parts", type=Path, help="write manifest v1 parts alongside verified --out")
    parser.add_argument(
        "--accept-reporter",
        action="store_true",
        help="accept an import operator in Creator when Reporter preserves the model author",
    )
    args = parser.parse_args()
    if args.source_parts and args.action != "verify":
        parser.error("--source-parts requires verify")
    if args.out.exists():
        raise Mismatch("Output already exists")
    model, config, accounts = (
        load(args.tasks),
        load(args.config),
        model_accounts(args.accounts),
    )
    authenticate()
    if args.action == "prepare":
        assert_projects(config, empty=True)
        result = prepare_payload(model, config, accounts)
    else:
        result = verify_dataset(model, config, accounts, args.accept_reporter)
    save(args.out, result)
    if result.get("status") == "mismatch":
        return 1
    if args.source_parts:
        source_parts(args.source_parts, args.out, result, model, args.config)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Mismatch as error:
        raise SystemExit(str(error)) from None
    except (KeyError, TypeError, ValueError) as error:
        raise SystemExit(
            f"Invalid Jira response or demo input ({type(error).__name__})"
        ) from None
    except OSError as error:
        raise SystemExit(
            f"Cannot read or write a demo file ({type(error).__name__})"
        ) from None
