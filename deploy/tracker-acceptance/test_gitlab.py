from datetime import datetime, timedelta, timezone
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from types import SimpleNamespace
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, patch

from evidence import CheckFailed, Evidence
from gitlab import (
    CAPABILITIES, check_gitlab_source, check_increment, completed_round, connect, facts, load_inputs, package,
    sync_and_snapshot, upload,
)
from observe import run as observe


WHEN = "2026-11-01T10:00:00Z"
ID = "00000000-0000-4000-8000-000000000001"
HEAD = "a" * 40
NEW_HEAD = "b" * 40


def record(kind, native_id, payload, native_ns="", **extra):
    return {"record_kind": kind, "native_id": native_id, "native_ns": native_ns,
            "payload": payload, **extra}


class GitLabAcceptanceTests(unittest.TestCase):
    def test_archive_is_verified_and_parsed_without_extracting_files(self):
        output = BytesIO()
        with tarfile.open(fileobj=output, mode="w:gz") as archive:
            for name in ("manifest.json", "records.jsonl"):
                info = tarfile.TarInfo(name)
                info.size = 3
                archive.addfile(info, BytesIO(b"{}\n"))
        packed = output.getvalue()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "import.tar.gz"
            path.write_bytes(packed)
            evidence = Evidence(None, "local")
            self.assertEqual(package(path, sha256(packed).hexdigest(), evidence), (packed, {}, [{}]))
            with self.assertRaisesRegex(CheckFailed, "differs from the dataset manifest"):
                package(path, "0" * 64, evidence)

    def test_manifest_binds_archives_to_source_project_and_pipeline_sha(self):
        source = {"provider": "gitlab", "instance_key": "gitlab-fixture", "edition": "CE", "version": "19.6.1-ce"}
        period = {"from": WHEN, "to": "2026-11-02T10:00:00Z"}
        project = {"kind": "repository", "native_id": "10"}
        mr = record("merge_request", "21", {"head_sha": HEAD, "project_native_id": "10"})
        pipeline = record("ci_run", "22", {"sha": HEAD, "project_native_id": "10"})
        job = record("ci_attempt", "23", {"run_native_id": "22"})

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "import/gitlab").mkdir(parents=True)
            manifest = {"schema_version": "1", "sources": [{
                "organization_id": "org-1", "instance_id": "gitlab-1", "completeness": "complete",
                "versions": {"source_instance_key": source["instance_key"]}, "backfill": period,
                "objects": [{
                    "identity": {"object_kind": row["record_kind"], "native_id": row["native_id"],
                                 "native_ns": row["native_ns"], "organization_id": "org-1", "instance_id": "gitlab-1"},
                    "sha": HEAD,
                } for row in (mr, pipeline, job)],
            }], "import_packages": {}}
            for schema, rows in (("merge_requests", [mr]), ("ci_runs", [pipeline, job])):
                path = root / f"import/gitlab/{schema}.tar.gz"
                meta = {"schema_id": schema, "schema_version": "1", "source": source, "period": period,
                        "area": project, "selection": {"truncated": []}}
                with tarfile.open(path, "w:gz") as archive:
                    for name, data in (("manifest.json", json.dumps(meta)), ("records.jsonl", "\n".join(map(json.dumps, rows)))):
                        raw = data.encode()
                        info = tarfile.TarInfo(name)
                        info.size = len(raw)
                        archive.addfile(info, BytesIO(raw))
                manifest["import_packages"][path.relative_to(root).as_posix()] = sha256(path.read_bytes()).hexdigest()
            options = SimpleNamespace(manifest=root / "manifest.json", dataset_org="org-1", dataset_instance="gitlab-1",
                                      organization=ID, project="10")
            options.manifest.write_text(json.dumps(manifest))
            evidence = Evidence(None, "local")
            _, _, actual = load_inputs(options, evidence)
            self.assertIn(("ci_attempt", "", "23"), actual)
            self.assertEqual(evidence.results["dataset"]["archive_sha256"],
                             {schema: manifest["import_packages"][f"import/gitlab/{schema}.tar.gz"]
                              for schema in ("merge_requests", "ci_runs")})
            manifest["sources"][0]["objects"][-1]["sha"] = NEW_HEAD
            options.manifest.write_text(json.dumps(manifest))
            with self.assertRaisesRegex(CheckFailed, "attempt identity or pipeline SHA differs"):
                load_inputs(options, Evidence(None, "local"))

    def test_reconciliation_distinguishes_event_time_and_namespaces(self):
        event = {"event_kind": "ready"}
        rows = [record("mr_event", "note/1", event, namespace, event_time=WHEN) for namespace in ("21", "22")]
        rows.append(record("mr_event", "note/2", {"event_kind": "comment", "system_note": True},
                           "21", event_time=WHEN))
        parsed = facts(rows)
        self.assertEqual(set(parsed), {("mr_event", "21", "note/1"), ("mr_event", "22", "note/1")})
        actual = [{**row, "entity_id": ID, "value": {"event_kind": "ready", "event_time": "2026-11-01T13:00:00+03:00"}}
                  for row in parsed.values()]
        self.assertEqual(next(iter(facts(actual, from_db=True).values()))["value"],
                         next(iter(parsed.values()))["value"])
        with self.assertRaisesRegex(CheckFailed, "duplicate native identity"):
            facts(rows + rows)

    def test_increment_requires_new_head_comment_and_retry_in_same_configuration(self):
        attempt = {"run_native_id": "1", "job_key": "test", "config_fingerprint": "a",
                   "attempt_no": 1, "native_status": "failed"}
        baseline = facts([record("merge_request", "42", {"head_sha": HEAD}), record("ci_attempt", "1", attempt)])
        changed = [record("merge_request", "42", {"head_sha": NEW_HEAD}), record("ci_attempt", "1", attempt),
                   record("mr_revision", "2", {"head_sha": NEW_HEAD}, "42"),
                   record("mr_event", "note/1", {"event_kind": "comment"}, "42", event_time=WHEN)]
        retry = {**attempt, "attempt_no": 2, "native_status": "success"}
        check_increment(baseline, facts(changed + [record("ci_attempt", "2", retry)]))
        with self.assertRaisesRegex(CheckFailed, "distinct GitLab retry"):
            check_increment(baseline, facts(changed + [
                record("ci_attempt", "2", {**retry, "config_fingerprint": "b"}),
            ]))

    @patch("gitlab.Client")
    def test_source_version_and_instance_are_checked_before_connecting(self, client):
        url = "https://gitlab.test"
        source = {"source_url": url, "edition": "Community Edition", "version": "19.6.1",
                  "versions": {"source_instance_key": url}}
        client.return_value.origin = url
        client.return_value.request.return_value = {"enterprise": False, "version": "19.6.1-ce"}
        evidence = Evidence(None, "local")
        expected = {"version": "19.6.1-ce", "edition": "CE", "instance_key": url}
        self.assertEqual(check_gitlab_source(source, "fixture", evidence), expected)

        client.return_value.request.return_value["instance_id"] = "different-instance"
        with self.assertRaisesRegex(CheckFailed, "live GitLab instance key differs"):
            check_gitlab_source(source, "fixture", evidence)
        source["versions"]["source_instance_key"] = "different-instance"
        self.assertEqual(check_gitlab_source(source, "fixture", evidence)["instance_key"], "different-instance")

        client.return_value.request.return_value["version"] = "19.6.2-ce"
        with self.assertRaisesRegex(CheckFailed, "live GitLab version or edition differs"):
            check_gitlab_source(source, "fixture", evidence)

    def test_persisted_gitlab_probe_requires_all_capabilities(self):
        capabilities = [{"capability": name, "state": "verified"} for name in sorted(CAPABILITIES)]
        url = "https://gitlab.test"
        source = {"source_url": url, "edition": "Community Edition", "version": "19.6.1",
                  "backfill": {"from": WHEN}}
        probe = {"id": ID, "status": "succeeded", "edition": "CE", "source_version": "19.6.1-ce",
                 "capabilities": capabilities}
        active = {"id": ID, "status": "active", "access_mode": "service_account", "provider": "gitlab",
                  "scopes": [{"kind": "repository", "native_scope_id": "1"}], "capabilities": capabilities,
                  "instance": {"base_url": url, "edition": "CE", "source_version": "19.6.1-ce"}}

        def api(operation, method, path, status, body=None, **kwargs):
            if operation == "createConnection":
                kwargs["response_headers"]["ETag"] = '"1"'
            elif operation == "activateConnection":
                self.assertEqual(kwargs["headers"], {"If-Match": '"1"'})
                self.assertEqual(body, {"probe_id": ID})
                return active
            elif operation == "getConnectionProbe":
                return probe
            return {"id": ID}

        options = SimpleNamespace(run_id="local", project="1", wait=0)
        evidence = Evidence(None, "local")
        version = {"edition": "CE", "version": "19.6.1-ce"}
        self.assertEqual(connect(api, source, {"read_token": "fixture"}, version, options, evidence), ID)
        probe["capabilities"] = capabilities[1:]
        with self.assertRaisesRegex(CheckFailed, "missing expected capabilities"):
            connect(api, source, {"read_token": "fixture"}, version, options, evidence)

    @patch("gitlab.read_snapshot")
    @patch("gitlab.get_sync_status")
    @patch("gitlab.now")
    def test_increment_performs_four_new_rounds_and_rejects_changed_identity(self, clock, status, snapshot):
        initial = datetime(2026, 11, 1, tzinfo=timezone.utc)
        times = [initial + timedelta(minutes=i) for i in range(5)]
        clock.side_effect = times[1:]
        status.side_effect = [{"data_kinds": [
            {"data_kind": kind, "phase": "incremental", "last_outcome": "success", "completeness": "complete",
             "last_attempt_at": at.isoformat(), "watermark": at.isoformat(),
             "last_success_at": at.isoformat(), "failed_page_present": False}
            for kind in ("merge_requests", "ci")]} for at in times]
        expected = facts([record("merge_request", "42", {"head_sha": NEW_HEAD})])
        row = {**next(iter(expected.values())), "entity_id": ID}
        snapshot.side_effect = [[row], [row], [row], [{**row, "entity_id": "different"}]]
        evidence = Evidence(None, "local")
        evidence.results.update(rounds=[], reconciliation=[])
        options = SimpleNamespace(baseline=False, project="1", organization=ID, wait=0)
        api = Mock(return_value={"id": ID, "status": "succeeded"})
        with self.assertRaisesRegex(CheckFailed, "replay changed"):
            sync_and_snapshot(options, evidence, None, {}, api, ID, ID, expected)
        self.assertEqual([entry["phase"] for entry in evidence.results["rounds"]],
                         ["changed", "repeat-1", "repeat-2", "repeat-3"])
        self.assertEqual(sum(c.args[0] == "requestSyncRun" for c in api.call_args_list), 8)

    def test_old_reconciliation_cannot_complete_new_collection(self):
        previous = {"last_attempt_at": "2026-11-01T09:00:00Z", "watermark": "2026-11-01T09:01:00Z"}
        status = {"phase": "incremental", "last_outcome": "success", "completeness": "complete",
                  "last_attempt_at": WHEN, "last_success_at": "2026-11-01T10:02:00Z",
                  "watermark": previous["watermark"], "failed_page_present": False}
        since = datetime(2026, 11, 1, 10, tzinfo=timezone.utc)
        self.assertFalse(completed_round(status, previous, since))
        self.assertTrue(completed_round({**status, "watermark": "2026-11-01T10:01:00Z"}, previous, since))

    @patch("gitlab.receipt_journal")
    @patch("gitlab.receipt")
    def test_upload_uses_archives_and_requires_existing_identities(self, receipt, journal):
        client = Mock()
        client.request.return_value = {"receipt_id": ID}
        receipt.return_value = {"id": ID, "channel": "import", "status": "accepted", "schema_id": "ci_runs",
                                "schema_version": "1", "record_count": 2, "replay_count": 2,
                                "accepted_count": 0, "rejected_count": 0, "conflict_count": 0}
        options = SimpleNamespace(import_project=ID, wait=0)
        evidence = Evidence(None, "local")
        evidence.results["imports"] = []
        records = [record("ci_run", "3", {}), record("ci_attempt", "4", {})]
        journal.return_value = [
            {"record_no": number, "record_kind": row["record_kind"], "native_key": row["native_id"],
             "outcome": "replay", "reason_code": None}
            for number, row in enumerate(records, 1)
        ]
        packages = {"ci_runs": (b"fixture archive", {"source": {"instance_key": "gitlab-test"}}, records)}
        upload(options, evidence, client, {}, packages)
        request = client.request.call_args
        self.assertEqual(request.args[:3], ("createImport", "POST", "/api/v1/imports"))
        self.assertIn(b"Content-Type: application/gzip\r\n\r\nfixture archive", request.kwargs["body"])
        journal.return_value[1]["native_key"] = "5"
        with self.assertRaisesRegex(CheckFailed, "receipt journal differs"):
            upload(options, evidence, client, {}, packages)
        receipt.return_value.update(replay_count=1, accepted_count=1)
        with self.assertRaisesRegex(CheckFailed, "existing source identities"):
            upload(options, evidence, client, {}, packages)

    @patch("observe.product_session")
    @patch("observe.load_bundle")
    def test_credential_check_registers_gitlab_secrets_before_api_calls(self, load_bundle, session):
        tokens = {"read_token": "fixture-read-token", "write_token": "fixture-write-token",
                  "webhook_secret": "fixture-webhook-secret"}
        load_bundle.return_value = tokens
        evidence = Evidence(None, "local")

        def make_session(source, registered, sha):
            self.assertEqual(registered.secrets, set(tokens.values()))
            client = Mock()
            client.request.side_effect = [{"id": ID, "provider": "gitlab"}, {"connection_id": ID}]
            return client, {}

        session.side_effect = make_session
        with tempfile.TemporaryDirectory() as directory:
            logs, dump = (Path(directory) / name for name in ("logs.jsonl", "dump.sql"))
            logs.write_bytes(b'{"service":"fixture"}\n')
            dump.write_bytes(b"-- fixture dump\n")
            options = SimpleNamespace(command="credentials", provider="gitlab", sha="a" * 40,
                                      bundle=None, connection=ID, victorialogs=logs, core_dump=dump)
            observe(options, evidence)
            self.assertEqual(evidence.results["exports_checked"], {"victorialogs": 22, "core_dump": 16})
            dump.write_text(tokens["webhook_secret"], encoding="utf-8")
            with self.assertRaisesRegex(CheckFailed, "contains a protected value"):
                observe(options, evidence)
