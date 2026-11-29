"""Run the GitLab connection, reconciliation and fallback import checks."""

import argparse
from gzip import GzipFile
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import tarfile
from uuid import UUID

from evidence import (
    CheckFailed, Client, check, load_bundle, now, product_session, protect_gitlab_credentials,
    read_snapshot, run_report, timestamp,
)
from jira_cloud import API, get_sync_status, wait_for
from universal_import import check_journal, multipart, receipt, receipt_journal


SQL = Path(__file__).with_name("gitlab_snapshot.sql")
KINDS = {"merge_requests": "merge_requests", "ci_runs": "ci"}
CAPABILITIES = {"read_current", "read_links", "read_permissions", "webhook", "write_mr_comment"}
FIELDS = {
    "merge_request": ("head_sha", "state", "draft", "opened_at"),
    "mr_revision": ("head_sha", "created_at"),
    "mr_event": ("event_kind", "event_time"),
    "ci_run": ("sha", "native_status", "started_at", "finished_at"),
    "ci_attempt": ("run_native_id", "job_key", "config_fingerprint", "attempt_no", "native_status",
                   "started_at", "finished_at"),
}


def json_file(path, evidence):
    raw = path.read_bytes()
    evidence.guard(raw)
    return evidence.decode_json(raw)


def package(path, digest, evidence):
    with path.open("rb") as source:
        packed = source.read((25 << 20) + 1)
    check(len(packed) <= 25 << 20 and sha256(packed).hexdigest() == digest,
          "import archive differs from the dataset manifest")
    try:
        with GzipFile(fileobj=BytesIO(packed)) as stream:
            raw = stream.read((100 << 20) + 1)
        check(len(raw) <= 100 << 20, "import archive exceeds the unpacked size limit")
        with tarfile.open(fileobj=BytesIO(raw), mode="r:") as archive:
            members = archive.getmembers()
            check(sorted(member.name for member in members) == ["manifest.json", "records.jsonl"]
                  and all(member.isfile() for member in members), "unexpected import archive contents")
            meta = evidence.decode_json(archive.extractfile("manifest.json").read())
            rows = [evidence.decode_json(line) for line in archive.extractfile("records.jsonl")]
    except (EOFError, OSError, tarfile.TarError):
        raise CheckFailed("invalid GitLab import archive") from None
    return packed, meta, rows


def key(row):
    return row.get("kind", row.get("object_kind", row.get("record_kind"))), row["native_ns"], row["native_id"]


def times(value):
    return {name: timestamp(data).isoformat() if data is not None and name in {
        "opened_at", "created_at", "event_time", "started_at", "finished_at",
    } else data for name, data in value.items()}


def facts(rows, *, from_db=False):
    result = {}
    for row in rows:
        identity = key(row)
        kind = identity[0]
        if kind not in FIELDS:
            continue
        if from_db:
            value = row["value"]
        else:
            value = dict(row["payload"])
            if kind == "mr_event":
                if value.get("event_time_unknown") or (value.get("system_note") and (
                    value["event_kind"] == "comment"
                    or value["event_kind"] == "review" and value.get("review_state") != "changes_requested"
                )):
                    continue
                value["event_time"] = row["event_time"]
        check(identity not in result, "duplicate native identity in reconciliation")
        fact = {"kind": kind, "native_ns": identity[1], "native_id": identity[2],
                "value": times({field: value.get(field) for field in FIELDS[kind]})}
        if from_db:
            fact["entity_id"] = row["entity_id"]
        result[identity] = fact
    return result


def load_inputs(options, evidence):
    manifest = json_file(options.manifest, evidence)
    check(manifest["schema_version"] == "1", "unsupported dataset manifest")
    sources = [part for part in manifest["sources"]
               if (part["organization_id"], part["instance_id"]) == (options.dataset_org, options.dataset_instance)]
    check(len(sources) == 1 and sources[0]["completeness"] == "complete", "expected a complete GitLab source part")
    source = sources[0]
    binding = {}
    for entry in source["objects"]:
        ref = entry["identity"]
        check((ref["organization_id"], ref["instance_id"]) == (options.dataset_org, options.dataset_instance),
              "identity leaves the selected GitLab source")
        identity = key(ref)
        check(identity not in binding, "duplicate identity in source manifest")
        binding[identity] = entry
    packages = {}
    archive_hashes = {}
    rows = []
    instance = source["versions"]["source_instance_key"]
    root = options.manifest.resolve().parent
    for schema in KINDS:
        suffix = "/gitlab/" + schema + ".tar.gz"
        paths = [name for name in manifest["import_packages"] if ("/" + name).endswith(suffix)]
        check(len(paths) == 1, "expected one dataset archive per GitLab schema")
        path = paths[0]
        archive = (root / path).resolve()
        check(archive.is_relative_to(root), "import package path leaves dataset directory")
        digest = manifest["import_packages"][path]
        packed, meta, records = package(archive, digest, evidence)
        check(meta["source"]["provider"] == "gitlab" and meta["source"]["instance_key"] == instance
              and meta["schema_id"] == schema and meta["schema_version"] == "1"
              and meta["area"]["native_id"] == options.project
              and meta["area"]["kind"] in {"repository", "ci_project"}
              and meta["period"] == source["backfill"]
              and not meta["selection"]["truncated"], "GitLab archive has incompatible scope, period or schema")
        check(all(record["payload"]["project_native_id"] == options.project for record in records
                  if record["record_kind"] in {"merge_request", "ci_run"}), "archive leaves the selected project")
        packages[schema] = (packed, meta, records)
        archive_hashes[schema] = digest
        rows.extend(records)
    expected = facts(rows)
    for kind, sha_field in (("merge_request", "head_sha"), ("ci_run", "sha")):
        selected = [fact for identity, fact in expected.items() if identity[0] == kind]
        check(bool(selected), "expected both merge requests and pipelines")
        for fact in selected:
            entry = binding.get(key(fact))
            check(entry and entry["sha"] == fact["value"][sha_field], "archive identity or SHA differs from source manifest")
    for identity, fact in expected.items():
        if identity[0] == "ci_attempt":
            run = expected.get(("ci_run", "", fact["value"]["run_native_id"]))
            entry = binding.get(identity)
            check(run and entry and entry["sha"] == run["value"]["sha"],
                  "archive attempt identity or pipeline SHA differs from source manifest")
    evidence.results.update(dataset={"organization": options.dataset_org, "instance": options.dataset_instance,
                                     "project": options.project, "period": source["backfill"],
                                     "archive_sha256": archive_hashes},
                            organization=options.organization)
    return source, packages, expected


def check_connection(connection, connection_id, source, version, project):
    check(connection["id"] == connection_id and connection["provider"] == "gitlab"
          and connection["status"] == "active" and connection["access_mode"] == "service_account",
          "expected the requested active GitLab service connection")
    instance = connection["instance"]
    check(instance["base_url"] == source["source_url"].rstrip("/")
          and instance["edition"] == version["edition"] and instance["source_version"] == version["version"],
          "persisted GitLab version, edition or URL differs")
    check(CAPABILITIES <= {cap["capability"] for cap in connection["capabilities"] if cap["state"] == "verified"},
          "expected verified GitLab capabilities")
    check([(row["kind"], row["native_scope_id"]) for row in connection["scopes"]] == [("repository", project)],
          "connection scope differs from the selected GitLab project")


def check_increment(baseline, expected):
    added = expected.keys() - baseline.keys()
    check(baseline.keys() <= expected.keys(), "updated inputs lost baseline facts")
    changed_heads = {identity[2]: fact["value"]["head_sha"] for identity, fact in expected.items()
                     if identity[0] == "merge_request" and identity in baseline
                     and fact["value"]["head_sha"] != baseline[identity]["value"]["head_sha"]}
    check(any(identity[0] == "mr_revision" and identity[1] in changed_heads
              and expected[identity]["value"]["head_sha"] == changed_heads[identity[1]] for identity in added),
          "updated inputs require a new MR head and revision")
    check(any(identity[0] == "mr_event" and identity[1] in changed_heads
              and expected[identity]["value"]["event_kind"] == "comment" for identity in added),
          "updated inputs require a new comment on the changed MR")

    def attempts(rows, status):
        return {(value["run_native_id"], value["job_key"], value["config_fingerprint"], value["attempt_no"])
                for row in rows if row["kind"] == "ci_attempt"
                for value in (row["value"],) if value["native_status"] == status}

    failed = attempts(baseline.values(), "failed") & attempts(expected.values(), "failed")
    retries = attempts((expected[identity] for identity in added), "success")
    check(any(number > 1 and (run, job, config, number - 1) in failed
              for run, job, config, number in retries), "updated inputs require a distinct GitLab retry")


def check_gitlab_source(source, read_token, evidence):
    gitlab = Client(source["source_url"], evidence)
    live = gitlab.request("gitlabVersion", "GET", "/api/v4/version", [200],
                          headers={"PRIVATE-TOKEN": read_token})
    version = live["version"]
    edition = "EE" if live.get("enterprise") is True or version.endswith("-ee") else "CE"
    check(live.get("enterprise") is not None or version.endswith(("-ce", "-ee")), "GitLab edition is missing")
    instance = live.get("instance_id")
    if not isinstance(instance, str) or not instance.strip():
        instance = gitlab.origin
    expected = {"edition": source["edition"], "version": source["version"],
                "instance_key": source["versions"]["source_instance_key"]}
    actual = {"version": version, "edition": edition, "instance_key": instance}
    evidence.results["source"] = {"expected": expected, "actual": actual}
    check(instance == expected["instance_key"], "live GitLab instance key differs from the dataset manifest")
    check(source["edition"] in ({"CE", "Community Edition"} if edition == "CE" else {"EE", "Enterprise Edition"})
          and version.removesuffix("-ce").removesuffix("-ee")
          == source["version"].removesuffix("-ce").removesuffix("-ee"),
          "live GitLab version or edition differs from the dataset manifest")
    return actual


def connect(api, source, credentials, actual, options, evidence):
    headers = {}
    draft = api("createConnection", "POST", "/connections", 201, {
        "name": "GitLab acceptance " + options.run_id, "provider": "gitlab",
        "base_url": source["source_url"], "adapter_kind": "builtin", "adapter_url": None,
        "adapter_key": None, "credentials": credentials, "scopes": [
            {"kind": "repository", "native_scope_id": options.project, "history_from": source["backfill"]["from"]},
        ],
    }, response_headers=headers)
    connection_id = str(UUID(draft["id"]))
    evidence.results["connection"] = connection_id
    path = "/connections/" + connection_id
    check(headers["ETag"], "createConnection returned no ETag")
    probe = api("startConnectionProbe", "POST", path + "/probes", 202)
    probe_id = str(UUID(probe["id"]))
    result = wait_for(lambda: api("getConnectionProbe", "GET", path + "/probes/" + probe_id, 200),
                      lambda row: row["status"] in {"succeeded", "failed"}, options.wait, "probe did not finish")
    evidence.results["probe"] = result
    check(result["id"] == probe_id and result["status"] == "succeeded"
          and result["edition"] == actual["edition"] and result["source_version"] == actual["version"]
          and CAPABILITIES <= {cap["capability"] for cap in result["capabilities"] if cap["state"] == "verified"},
          "GitLab probe is missing expected capabilities, edition or version")
    active = api("activateConnection", "POST", path + "/activation", 200,
                 {"probe_id": probe_id}, headers={"If-Match": headers["ETag"]})
    check_connection(active, connection_id, source, actual, options.project)
    return connection_id


def completed_round(row, previous, since):
    if (row.get("phase") != "incremental" or row.get("last_outcome") != "success"
            or row.get("completeness") != "complete" or row["failed_page_present"]):
        return False
    if not all(row.get(field) for field in ("last_attempt_at", "watermark", "last_success_at")):
        return False
    for field in ("last_attempt_at", "watermark"):
        if previous.get(field) and timestamp(row[field]) <= timestamp(previous[field]):
            return False
    attempt = timestamp(row["last_attempt_at"])
    return since <= attempt <= timestamp(row["watermark"]) <= timestamp(row["last_success_at"])


def sync_and_snapshot(options, evidence, client, headers, api, connection_id, instance, expected):
    def status():
        latest = get_sync_status(client, headers, connection_id)
        evidence.results["last_reconcile"] = latest.get("last_reconcile")
        return {row["data_kind"]: row for row in latest["data_kinds"]}

    def compare(phase):
        entry = {"phase": phase, "expected": [expected[k] for k in sorted(expected)]}
        evidence.results["reconciliation"].append(entry)

        def compare_once():
            snapshot = read_snapshot(SQL, evidence, organization=options.organization,
                                     instance=instance, project=options.project)
            actual = facts(snapshot, from_db=True)
            entry["actual"] = list(actual.values())
            entry["matches"] = {k: {f: v for f, v in row.items() if f != "entity_id"}
                                for k, row in actual.items()} == expected
            return actual if entry["matches"] else None

        return wait_for(compare_once, bool, options.wait, phase + ": normalized facts differ")

    def wait_for_sync(phase, previous, since):
        def finished():
            actual = status()
            evidence.results["sync_status"] = actual
            if all(completed_round(actual.get(kind, {}), previous.get(kind, {}), since) for kind in KINDS.values()):
                return actual
            return None

        completed = wait_for(finished, bool, options.wait, phase + ": collection did not succeed")
        evidence.results["rounds"].append({"phase": phase, "status": completed,
                                           "last_reconcile": evidence.results["last_reconcile"]})
        return completed

    def resume():
        for kind in KINDS.values():
            started = api("requestSyncRun", "POST", "/connections/" + connection_id + "/sync-runs", 202,
                          {"kind": "resume", "data_kind": kind})
            operation_id = str(UUID(started["id"]))
            operation = wait_for(lambda: api("getBackgroundOperation", "GET", "/operations/" + operation_id, 200),
                                 lambda row: row["status"] in {"succeeded", "failed"}, options.wait,
                                 "sync operation did not finish")
            check(operation["id"] == operation_id and operation["status"] == "succeeded", "sync operation failed")

    if options.baseline:
        wait_for_sync("backfill", {}, options.activated_after)
        return compare("backfill")

    previous = status()
    previous_facts = None
    for phase in ("changed", "repeat-1", "repeat-2", "repeat-3"):
        since = now()
        resume()
        previous = wait_for_sync(phase, previous, since)
        actual = compare(phase)
        if previous_facts is not None:
            check(actual == previous_facts, "replay changed normalized facts or their entity IDs")
        previous_facts = actual
    return previous_facts


def upload(options, evidence, client, headers, packages):
    for schema, (packed, meta, records) in packages.items():
        count = len(records)
        fields = {
            "schema_id": schema, "schema_version": "1", "source_provider": "gitlab",
            "source_instance_key": meta["source"]["instance_key"], "project_id": options.import_project,
        }
        content_type, body = multipart(fields, packed, filename="records.tar.gz", content_type="application/gzip")
        submitted = client.request("createImport", "POST", API + "/imports", [202], body=body,
                                   headers={**headers, "Content-Type": content_type})
        result = receipt(client, headers, submitted["receipt_id"], options.wait)
        entry = {"schema": schema, "expected_replays": count, "actual": result}
        evidence.results["imports"].append(entry)
        check(result["channel"] == "import" and result["schema_id"] == schema and result["schema_version"] == "1"
              and result["status"] == "accepted" and result["record_count"] == count and result["replay_count"] == count
              and not any(result[field] for field in ("rejected_count", "conflict_count", "accepted_count")),
              "fallback import did not resolve all records to existing source identities")
        entry["journal"] = receipt_journal(client, headers, result["id"])
        check_journal(entry, records, ["replay"] * count)


def run(options, evidence):
    bundle = load_bundle(options.bundle)
    credentials = protect_gitlab_credentials(bundle, evidence)
    client, headers = product_session(bundle, evidence, options.sha)
    headers["Content-Type"] = "application/json"

    def api(operation, method, path, status, data=None, **kwargs):
        return client.request(operation, method, API + path, [status],
                              headers={**headers, **kwargs.pop("headers", {})}, **kwargs,
                              body=json.dumps(data).encode() if data is not None else None)

    source, packages, expected = load_inputs(options, evidence)
    check(source["source_url"].rstrip("/") == bundle["gitlab_url"].rstrip("/"),
          "GitLab URL in dataset differs from the authorized URL in the SOPS bundle")
    evidence.results.update(rounds=[], reconciliation=[], imports=[])
    version = check_gitlab_source(source, credentials["read_token"], evidence)
    if options.baseline:
        options.activated_after = now()
        connection_id = connect(api, source, credentials, version, options, evidence)
    else:
        baseline = json_file(options.baseline_report, evidence)
        check(baseline["scenario"] == "gitlab-reconciliation" and baseline["outcome"] == "passed"
              and baseline["organization"] == options.organization and baseline["release_sha"] == options.sha
              and baseline["dataset"]["project"] == options.project
              and baseline["dataset"]["organization"] == options.dataset_org
              and baseline["dataset"]["instance"] == options.dataset_instance
              and baseline["source"]["actual"] == version,
              "expected a successful baseline for this organization, project, source and release")
        connection_id = str(UUID(baseline["connection"]))
        baseline_rounds = baseline["reconciliation"]
        check(len(baseline_rounds) == 1 and baseline_rounds[0]["phase"] == "backfill"
              and baseline_rounds[0]["matches"], "expected a reconciled backfill in the baseline report")
        baseline_facts = facts(baseline_rounds[0]["actual"], from_db=True)
        check_increment(baseline_facts, expected)
        evidence.results["connection"] = connection_id
    persisted = api("getConnection", "GET", "/connections/" + connection_id, 200)
    check_connection(persisted, connection_id, source, version, options.project)
    evidence.results["persisted_connection"] = {key: persisted[key] for key in ("instance", "scopes", "capabilities")}
    instance = str(UUID(persisted["instance"]["id"]))
    if not options.baseline:
        check(instance == baseline["instance_id"], "stored instance differs from the baseline")
    evidence.results["instance_id"] = instance
    collected = sync_and_snapshot(options, evidence, client, headers, api, connection_id, instance, expected)
    if options.import_project:
        upload(options, evidence, client, headers, packages)
        snapshot = read_snapshot(SQL, evidence, organization=options.organization,
                                 instance=instance, project=options.project)
        after = facts(snapshot, from_db=True)
        evidence.results["import_identities_match"] = after == collected
        check(after == collected, "fallback import changed normalized facts or identities")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--organization", type=lambda value: str(UUID(value)), required=True)
    parser.add_argument("--dataset-org", required=True)
    parser.add_argument("--dataset-instance", required=True)
    parser.add_argument("--project", required=True, help="GitLab project ID")
    parser.add_argument("--wait", type=int, default=180)
    phase = parser.add_mutually_exclusive_group(required=True)
    phase.add_argument("--run-id", help="new connection name suffix for a restored baseline")
    phase.add_argument("--baseline-report", type=Path, help="run incremental collection and three replays")
    parser.add_argument("--import-project", type=lambda value: str(UUID(value)), help="craftPulse project UUID")
    options = parser.parse_args()
    options.baseline = options.run_id is not None
    if not re.fullmatch(r"[1-9][0-9]*", options.project) or options.wait < 1:
        parser.error("project must be a positive GitLab ID and wait must be positive")
    if not re.fullmatch(r"[0-9a-f]{40}", options.sha):
        parser.error("invalid release SHA")
    if options.import_project and not options.baseline:
        parser.error("run the fallback import with the restored baseline")
    run_report(parser, options, "gitlab-reconciliation", run)


if __name__ == "__main__":
    main()
