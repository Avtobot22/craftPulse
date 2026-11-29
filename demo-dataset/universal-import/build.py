"""Build the demo import bundles from the task model and a verified GitLab export."""

import argparse
from datetime import datetime
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile
from tempfile import TemporaryDirectory

LIMITS = (25 << 20, 100 << 20, 1000)
TASK_METRICS = "T04 T05 T07 T08 T10 T11 T12 T13 T14 T15 T18 T23"
METRICS = {
    "tasks": f"{TASK_METRICS} A24",
    "task_events": f"{TASK_METRICS} A23 A24 A28",
    "merge_requests": "A05 A06 A07 A10 A18 A20 A22 A23 A24 A28 A30 T28",
    "ci_runs": "I01 I02 I03 I04 I05 I06 I07 I08 I09 I19",
    "junit": "I03 I04 I05 I07 I08 I09 I19",
    "coverage": "I25 I26",
}


def encoded(value):
    return (json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False,
                       separators=(",", ":")) + "\n").encode()


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def manifest(schema, source, area, period, completeness, count, truncated=()):
    return {
        "schema_id": schema, "schema_version": "1", "source": source,
        "area": area, "period": period, "completeness": completeness,
        "selection": {"cursor": None, "next_cursor": None, "end": True,
                      "total_count": count, "truncated": list(truncated)},
        "snapshot": False, "read_id": None,
        "producer": {"name": "craftpulse-demo-import", "version": "1"},
        "created_at": period["to"],
    }


def archive(entries):
    require(len(entries) <= LIMITS[2], "too many archive files")
    packed = io.BytesIO()
    with gzip.GzipFile(fileobj=packed, mode="wb", filename="", mtime=0) as stream:
        with tarfile.open(fileobj=stream, mode="w|", format=tarfile.USTAR_FORMAT) as tar:
            for name, content in entries.items():
                info = tarfile.TarInfo(name)
                info.size = len(content)
                info.mode = 0o644
                tar.addfile(info, io.BytesIO(content))
    data = packed.getvalue()
    unpacked = len(gzip.decompress(data))
    require(len(data) <= LIMITS[0] and unpacked <= LIMITS[1], "archive exceeds NFR-07")
    return data, (len(data), unpacked, len(entries))


def package(output, name, meta, records, checker, *, rejected=(), attachments=None):
    files = {"manifest.json": encoded(meta)}
    files.update(attachments or {})
    files["records.jsonl"] = b"".join(map(encoded, records))
    data, (packed, unpacked, count) = archive(files)
    path = output / f"{name}.tar.gz"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    expected = (len(records) - len(rejected), len(rejected))
    result = subprocess.run([checker, "check", str(path)], capture_output=True, text=True)
    totals = f"records: {expected[0]} accepted, {expected[1]} rejected"
    actual_rejections = tuple(
        (int(match[1]), match[2])
        for line in result.stdout.splitlines()
        if (match := re.fullmatch(r"record (\d+) rejected .*? ([a-z_]+): .*", line))
    )
    require(result.returncode == (2 if rejected else 0)
            and totals in result.stdout.splitlines() and actual_rejections == rejected,
            f"{name}: unexpected envelope check result\n{result.stdout[-3000:]}{result.stderr}")
    upload = None
    if not attachments:
        upload = f"{name}.json"
        (output / upload).write_bytes(encoded(records))
    return {
        "path": f"{name}.tar.gz", "sha256": sha256(data),
        "packed_bytes": packed, "unpacked_bytes": unpacked, "files": count,
        "manifest": meta, "create_import_file": upload,
        "expected_receipt": {
            "record_count": len(records), "accepted_count": expected[0],
            "rejected_count": expected[1], "status": "partial" if rejected else "accepted",
            "affected_metrics": METRICS[meta["schema_id"]].split(),
            "rejections": [{"record_no": number, "reason_code": "missing_source_id"}
                           for number, _ in rejected],
        },
    }


def source_time(value):
    timestamp = datetime.fromisoformat(value["utc"].replace("Z", "+00:00"))
    offset = datetime.fromisoformat("2000-01-01T00:00:00" + value["original_offset"].replace("Z", "+00:00"))
    return timestamp.astimezone(offset.tzinfo).isoformat(timespec="seconds")


def record(kind, native_id, payload, *, native_ns="", at=None, observed=None):
    return {
        "record_class": "event" if kind == "task_event" else "object",
        "record_kind": kind, "payload_schema": f"{kind}/1",
        "native_ns": native_ns, "native_id": native_id, "source_revision": None,
        "event_time": at, "observed_time": observed, "file": None, "payload": payload,
    }


def task_records(model, project):
    tasks, events, gaps, late = [], [], [], []
    selected = [task for task in model["tasks"] if task["project_id"] == project["id"]]
    statuses = {status["name"]: status["category"] for status in project["statuses"]}
    metadata = [
        record("task_status", name, {"name": name, "category": category, "project_native_id": project["id"]})
        for name, category in sorted(statuses.items())
    ]
    metadata += [record("task_type", name, {"name": name, "subtask": False}) for name in project["types"]]
    metadata += [record("task_resolution", name, {"name": name}) for name in project["resolutions"]]
    for task in selected:
        task_id = task["id"]
        history = task["events"]
        fields = dict(history[0]["initial"])
        has_gap = task["key"] == "IMP-5"
        for index, event in enumerate(history):
            field = event["field"]
            at = source_time(event["event_time"])
            observed = source_time(event["observed_time"]) if event["observed_time"] else at
            native_id = f"{task_id}/created" if index == 0 else f"e{index + 1:02d}/{field or 'comment'}"
            if has_gap and index:
                # One source page of ten entries is unavailable between creation and the first visible change.
                native_id = f"e{index + 11:02d}/{field or 'comment'}"
                if index == 1:
                    gaps.append({"record_kind": "task", "native_ns": "", "native_id": task_id,
                                 "history_from": at})
            payload = {"task_native_id": task_id, "event_kind": event["kind"],
                       "actor_account_native_id": event["author_id"]}
            if field:
                fields[field] = event["to"]
                payload["field_native_id"] = field
                before, after = ("before_account_native_id", "after_account_native_id") if field == "assignee" else (
                    "before_value", "after_value")
                payload.update({before: event["from"] or None, after: event["to"] or None})
            events.append(record("task_event", native_id, payload, native_ns=task_id, at=at, observed=observed))
            if datetime.fromisoformat(observed) > datetime.fromisoformat(at):
                late.append({"task_id": task_id, "event_id": native_id, "dataset_event_id": event["id"],
                             "event_time": at, "observed_time": observed})
        tasks.append(record("task", task_id, {
            "project_native_id": project["id"], "task_key": task["key"], "title": task["summary"],
            "status_native_id": fields["status"], "type_native_id": fields["type"],
            "resolution_native_id": fields.get("resolution") or None,
            "assignee_account_native_id": fields.get("assignee") or None,
            "created_at": source_time(history[0]["event_time"]), "updated_at": at,
            "size": fields.get("size") or None, "team": fields.get("team") or None,
            "raw_fields": {"flagged": fields["flagged"]} if fields.get("flagged") else None,
        }))
    return tasks, events, metadata, gaps, late


def task_bundle(output, model, checker):
    project, = [project for project in model["projects"] if project["id"] == "import-project"]
    source = {"provider": "universal", "instance_key": project["instance_id"], "edition": None, "version": None}
    area = {"kind": "tracker_project", "native_id": project["id"], "key": project["key"]}
    period = model["period"]
    tasks, events, metadata, gaps, late = task_records(model, project)
    jira = {task["key"]: task["id"] for task in model["tasks"] if task["project_id"] == "jira-project-a"}
    collisions = [
        {"key": task["payload"]["task_key"], "import_task_id": task["native_id"],
         "jira_task_id": jira[task["payload"]["task_key"]]}
        for task in tasks if task["payload"]["task_key"] in jira
    ]
    require(len(tasks) == 20 and len(events) == 200, "expected 20 import tasks and 200 events")
    require(collisions and len(gaps) == 1 and late, "task model is missing an import variant")
    task_package = package(output, "tasks/tasks", manifest("tasks", source, area, period, "complete", 20),
                           tasks + metadata, checker)
    history = package(output, "tasks/task-events",
                      manifest("task_events", source, area, period, "partial", 200, gaps), events, checker)
    valid = next(task for task in tasks if task["native_id"] == collisions[0]["import_task_id"])
    invalid = {**tasks[1], "native_id": ""}
    control = package(output, "tasks/v13-partial",
                      manifest("tasks", source, area, period, "partial", 2),
                      [valid, invalid], checker, rejected=((2, "missing_native_id"),))
    return {"packages": [task_package, history], "controls": [control],
            "variants": {"same-key-instances": collisions, "incomplete-history-page": gaps,
                         "late-event": late, "V-13": [{"accepted_task_id": valid["native_id"],
                                                       "rejected_record_no": 2}]}}


def identity(row):
    kind = row.get("record_kind", row.get("object_kind"))
    return kind, row["native_ns"], row["native_id"]


def objects_by_id(rows, kind):
    selected = [row for row in rows if row["record_kind"] == kind]
    indexed = {row["native_id"]: row for row in selected}
    require(len(indexed) == len(selected), f"duplicate GitLab {kind} ID")
    return indexed


def load_export(directory, schema):
    root = directory / schema
    meta = json.loads((root / "manifest.json").read_bytes())
    rows = [json.loads(line) for line in (root / "records.jsonl").read_text(encoding="utf-8").splitlines()]
    require(meta["schema_id"] == schema and meta["schema_version"] == "1"
            and meta["source"]["provider"] == "gitlab" and not meta["snapshot"],
            f"{schema}: expected canonical GitLab object export")
    return meta, rows


def verified_binding(bindings, row, sha):
    key = identity(row)
    binding = bindings.get(key)
    require(binding is not None and binding["sha"] == sha, f"{key}: ID or SHA differs from source manifest")
    return binding["dataset_id"]


def report_files(root, reports):
    paths = {}
    for row in reports:
        ref = row["file"]
        name = ref["path"]
        relative = Path(name)
        require(relative.as_posix() == name and len(relative.parts) > 1 and relative.parts[0] == "files"
                and not {"..", "."}.intersection(relative.parts), "invalid report path")
        file = (root / relative).resolve()
        require(file.is_relative_to(root.resolve()), "report path leaves export directory")
        data = file.read_bytes()
        require(sha256(data) == ref["sha256"] and len(data) == ref["size_bytes"], f"{name}: report hash or size mismatch")
        require(name not in paths, f"{name}: repeated report path")
        paths[name] = data
    scan = json.loads((root / "scan-manifest.json").read_bytes())
    wanted = set(paths)
    tools = []
    for tool in scan["tools"]:
        refs = [ref for ref in tool["reports"] if ref["file"]["path"] in wanted]
        if refs:
            tools.append({**tool, "reports": refs})
    return {"scan-manifest.json": encoded({**scan, "tools": tools}), **paths}


def gitlab_bundles(output, source_manifest, directory, period, checker):
    mr_meta, mr_rows = load_export(directory, "merge_requests")
    ci_meta, ci_rows = load_export(directory, "ci_runs")
    source = mr_meta["source"]
    scope = mr_meta["area"]
    instance_key = source_manifest["versions"]["source_instance_key"]
    require(source == ci_meta["source"] and source["instance_key"] == instance_key,
            "GitLab exports must use the source manifest's adapter instance key")
    require(scope["kind"] == "repository" and ci_meta["area"]["kind"] in {"repository", "ci_project"}
            and scope["native_id"] == ci_meta["area"]["native_id"],
            "MR and CI exports must describe the same GitLab project")
    require(source_manifest["schema_version"] == "1" and source_manifest["as_of"] == period["to"]
            and period == source_manifest["backfill"] == mr_meta["period"] == ci_meta["period"],
            "GitLab exports must cover the dataset period")
    bindings = {identity(item["identity"]): item for item in source_manifest["objects"]}
    require(len(bindings) == len(source_manifest["objects"]), "duplicate GitLab source identity")
    for item in bindings.values():
        ref = item["identity"]
        require(ref["instance_id"] == source_manifest["instance_id"]
                and ref["organization_id"] == source_manifest["organization_id"],
                "GitLab binding leaves the source manifest instance")
    mr = objects_by_id(mr_rows, "merge_request")
    runs = objects_by_id(ci_rows, "ci_run")
    attempts = objects_by_id(ci_rows, "ci_attempt")
    require(mr and runs, "GitLab export must include MR and CI runs")
    variants = {"api-fallback": [], "report-other-sha": []}
    for row in [*mr.values(), *runs.values()]:
        payload = row["payload"]
        require(payload["project_native_id"] == scope["native_id"], "MR or run leaves the selected GitLab project")
        sha = payload.get("head_sha") or payload["sha"]
        variants["api-fallback"].append({"dataset_id": verified_binding(bindings, row, sha), "sha": sha,
                                         "kind": row["record_kind"], "native_ns": row["native_ns"],
                                         "native_id": row["native_id"]})
    for attempt in attempts.values():
        run = runs[attempt["payload"]["run_native_id"]]
        verified_binding(bindings, attempt, run["payload"]["sha"])
    changes = []
    for schema, meta, rows in (("merge_requests", mr_meta, mr_rows), ("ci_runs", ci_meta, ci_rows)):
        rows = [row for row in rows if row["record_kind"] != "report_file"]
        # The selected fallback is a subset, so it cannot act as a full-source watermark.
        meta = manifest(schema, source, meta["area"], period, "partial", None, meta["selection"]["truncated"])
        changes.append(package(output, f"gitlab/{schema}", meta, rows, checker))

    reports = []
    for schema, fmt in (("junit", "junit_xml"), ("coverage", "cobertura")):
        rows = [row for row in ci_rows if row["record_kind"] == "report_file"
                and row["payload"]["report_kind"] == schema and row["payload"]["report_format"] == fmt]
        same_sha = []
        other_sha = []
        for row in rows:
            payload = row["payload"]
            sha = payload["sha"]
            dataset_id = verified_binding(bindings, row, sha)
            run = runs[payload["run_native_id"]]
            attempt = attempts[payload["attempt_native_id"]]
            require(attempt["payload"]["run_native_id"] == run["native_id"]
                    and row["native_ns"] == attempt["native_id"], "report refers to a different CI attempt")
            run_payload = run["payload"]
            mr_id = run_payload.get("mr_native_id")
            head = mr.get(mr_id)
            if not mr_id:
                ref = run_payload["ref_name"].removeprefix("refs/heads/")
                matches = [change for change in mr.values() if change["payload"]["source_branch"] == ref]
                head = matches[0] if len(matches) == 1 else None
            require(sha == run_payload["sha"] or head is not None,
                    "report with a different run SHA must refer to a selected MR")
            if head and sha != head["payload"]["head_sha"]:
                variants["report-other-sha"].append({
                    "dataset_id": dataset_id, "native_ns": row["native_ns"], "native_id": row["native_id"],
                    "sha": sha, "mr_native_id": head["native_id"], "head_sha": head["payload"]["head_sha"],
                })
                other_sha.append(row)
            else:
                same_sha.append(row)
        require(same_sha, f"missing {schema} reports for loaded runs")
        for name, group in ((schema, same_sha), (f"{schema}-other-sha", other_sha)):
            if group:
                meta = manifest(schema, source, ci_meta["area"], period, "partial", len(group))
                files = report_files(directory / "ci_runs", group)
                reports.append(package(output, f"reports/{name}", meta, group, checker, attachments=files))
    require(variants["report-other-sha"], "missing other-SHA report")
    return {"packages": changes, "variants": {"api-fallback": variants["api-fallback"]}}, {
        "packages": reports, "variants": {"report-other-sha": variants["report-other-sha"]},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tasks", required=True, type=Path)
    parser.add_argument("--checker", required=True, type=Path, help="built backend/cmd/envelope")
    parser.add_argument("--out", required=True, type=Path, help="new output directory")
    parser.add_argument("--gitlab-manifest", type=Path)
    parser.add_argument("--gitlab-export", type=Path)
    args = parser.parse_args()
    if bool(args.gitlab_manifest) != bool(args.gitlab_export):
        parser.error("--gitlab-manifest and --gitlab-export must be supplied together")
    model = json.loads(args.tasks.read_bytes())
    checker = str(args.checker.resolve())
    require(not args.out.exists(), "output directory already exists")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.out.parent) as temporary:
        output = Path(temporary) / "bundles"
        bundles = {"tasks": task_bundle(output, model, checker)}
        if args.gitlab_manifest:
            bundles["gitlab"], bundles["reports"] = gitlab_bundles(
                output, json.loads(args.gitlab_manifest.read_bytes()), args.gitlab_export, model["period"], checker)
        part = {"schema_version": "1", "period": model["period"], "as_of": model["as_of"], "bundles": bundles}
        (output / "import-manifest.json").write_bytes(encoded(part))
        output.rename(args.out)


if __name__ == "__main__":
    main()
