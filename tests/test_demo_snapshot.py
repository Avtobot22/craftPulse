import contextlib
import copy
from hashlib import sha256
import importlib.util
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "demo-dataset"))
import check_secrets
import reset
import source_inventory as inventory
import verify_sources as verify


class VerificationTest(unittest.TestCase):
    def setUp(self):
        self.sources = {}
        self.parts = []
        self.imported = {}
        self.datasets = {}
        for instance, source, kind, scope, amount in (
            ("jira-cloud-1", "jira_cloud", "task", "PA", 80),
            ("gitlab-1", "gitlab", "merge_request", "1", 10),
            ("github-1", "github", "git_document", "repo", 50),
            ("jenkins-1", "jenkins", "ci_run", "job", 20),
            ("confluence-dc-1", "confluence_dc", "wiki_document", "SPACE", 10),
        ):
            objects, bindings = {}, []
            for seq in range(amount):
                identifier = str(seq + 1)
                dataset_id = instance + "/" + identifier
                row = inventory.object_row("https://example.test/" + identifier, key=identifier,
                                           at="2026-01-01T12:00:00+03:00", sha="a" * 40, events={})
                objects[identifier] = row
                bindings.append({"dataset_id": dataset_id, "identity": {
                    "native_ns": scope, "native_id": identifier, "object_kind": kind,
                }, "sha": row["sha"], "event_time": {"utc": row["event_time"]}})
            self.datasets[source] = [binding["dataset_id"] for binding in bindings]
            self.parts.append({"instance_id": instance, "objects": bindings})
            self.sources[source] = {scope: {kind: objects}}
        self.jira_events = self.sources["jira_cloud"]["PA"]["task"]["1"]["events"]
        self.jira_events.update({
            f"{seq}/status": {"event_time": "2026-01-02T00:00:00Z", "change_sha256": "fingerprint"}
            for seq in range(1, 12)
        })
        for index in range(20):
            native = f"universal/{index + 1}"
            self.imported[native] = {"source": "universal", "native_id": native, "key": str(index + 1)}
        self.variants = [
            {"variant_id": variant, "object_ids": [
                "gitlab-1/1" if variant in verify.CHANGE_VARIANTS else "jira-cloud-1/1"]}
            for variant in verify.REQUIRED_VARIANTS - {"same-key-instances"}
        ]
        self.variants.extend([
            {"variant_id": "multi-period-history", "object_ids": self.datasets["jira_cloud"][:20]},
            {"variant_id": "same-key-instances", "object_ids": ["jira-cloud-1/1", "universal/1"]},
        ])
        self.manifest = {"sources": self.parts, "variants": self.variants}

    def compare(self, current, failed=()):
        with contextlib.redirect_stdout(io.StringIO()) as output:
            code = verify.compare(self.manifest, self.sources, current, set(failed), self.imported)
        return code, [json.loads(line) for line in output.getvalue().splitlines()]

    def test_detects_drift_in_all_five_sources_and_returns_to_zero(self):
        code, rows = self.compare(self.sources)
        self.assertEqual((code, rows[-1]["differences"]), (0, 0))
        current = copy.deepcopy(self.sources)
        task = current["jira_cloud"]["PA"]["task"]["1"]
        task["status"] = "transitioned"
        task["events"]["12/status"] = {"event_time": "2026-01-03T00:00:00Z", "change_sha256": "new"}
        current["gitlab"]["1"]["merge_request"]["1"]["events"]["note/1"] = {"event_time": "changed"}
        current["github"]["repo"]["git_document"]["1"]["sha"] = "b" * 40
        current["jenkins"]["job"]["ci_run"]["21"] = {}
        current["confluence_dc"]["SPACE"]["wiki_document"]["1"]["event_time"] = "changed"
        code, rows = self.compare(current)
        self.assertEqual(code, 1)
        self.assertEqual({row["source"] for row in rows if "path" in row}, set(self.sources))
        self.assertEqual(self.compare(self.sources)[0], 0)

    def test_reverting_jira_status_keeps_history_drift(self):
        current = copy.deepcopy(self.sources)
        events = current["jira_cloud"]["PA"]["task"]["1"]["events"]
        events.update({
            "12/status": {"event_time": "2026-01-03T00:00:00Z", "change_sha256": "transition"},
            "13/status": {"event_time": "2026-01-03T01:00:00Z", "change_sha256": "reverse"},
        })
        code, rows = self.compare(current)
        self.assertEqual((code, rows[-1]["differences"]), (1, 2))
        self.assertEqual(
            [(row["path"][-1], row["difference"]) for row in rows if "path" in row],
            [("12/status", "extra"), ("13/status", "extra")],
        )

    def test_history_variant_requires_second_page_of_jira_changelog(self):
        last_entry = self.jira_events.pop("11/status")
        self.jira_events.update({
            "10/assignee": last_entry,
            "1/created": {"event_time": "2026-01-01T00:00:00Z"},
            "21": {"event_time": "2026-01-02T00:00:00Z", "body_sha256": "comment"},
        })
        # The matching baseline has only ten changelog entries despite extra events.
        code, rows = self.compare(self.sources)
        history = next(row for row in rows if row.get("variant") == "incomplete-history-page")
        self.assertEqual((code, history["differences"], rows[-1]["differences"]), (1, 1, 1))
        self.assertEqual(history["objects"][0]["changelog_entries"], 10)
        self.assertIn("second changelog page", history["reason"])

        self.jira_events["11/status"] = last_entry
        code, rows = self.compare(self.sources)
        history = next(row for row in rows if row.get("variant") == "incomplete-history-page")
        self.assertEqual((code, history["differences"]), (0, 0))
        self.assertEqual(history["objects"][0]["changelog_entries"], 11)

    def test_rejects_failed_reader_and_missing_variant(self):
        current = {key: value for key, value in self.sources.items() if key != "jenkins"}
        self.assertEqual(self.compare(current, {"jenkins"})[0], 1)
        self.manifest["variants"] = []
        self.assertEqual(self.compare(self.sources)[0], 1)

    def test_import_counts_only_task_records(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            rows = [
                {"record_kind": "task", "native_id": "universal/1", "payload": {"task_key": "PA-7"}},
                {"record_kind": "task_status", "native_id": "Backlog"},
            ]
            data = "".join(json.dumps(row) + "\n" for row in rows).encode()
            archive_path = root / "tasks.tar.gz"
            with tarfile.open(archive_path, "w:gz") as archive:
                entry = tarfile.TarInfo("records.jsonl")
                entry.size = len(data)
                archive.addfile(entry, io.BytesIO(data))
            package = {"path": archive_path.name, "sha256": sha256(archive_path.read_bytes()).hexdigest(),
                       "manifest": {"schema_id": "tasks"}, "expected_receipt": {"rejected_count": 0}}
            imported = {"period": {}, "as_of": "end", "bundles": {"tasks": {"packages": [package],
                        "variants": {"incomplete-history-page": [{"native_id": "universal/1"}]}}}}
            (root / "import.json").write_text(json.dumps(imported), encoding="utf-8")
            manifest = {"period": {}, "as_of": "end", "imports": {"path": "import.json"},
                        "import_packages": {package["path"]: package["sha256"]}}
            self.assertEqual(verify.read_import_tasks(root, manifest), {"universal/1": {
                "source": "universal", "native_id": "universal/1", "key": "PA-7",
                "history_gap": True, "package": "tasks.tar.gz"}})

    def test_hash_mismatch_and_symlink_fail_before_read(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            (root / "data").write_bytes(b"example")
            digest = sha256(b"example").hexdigest()
            self.assertEqual(verify.checked_file(root, "data", digest), root / "data")
            (root / "link").symlink_to(root / "data")
            with self.assertRaises(inventory.StandError):
                verify.checked_file(root, "link", digest)
            (root / "data").write_bytes(b"modified")
            with self.assertRaisesRegex(inventory.StandError, "SHA-256 differs"):
                verify.checked_file(root, "data", digest)


class StandIntegrationTest(unittest.TestCase):
    def test_jira_collection_reads_second_changelog_page_at_demo_limit(self):
        client = Mock(url="https://example.test")
        at = "2026-01-01T12:00:00Z"
        issue = {"id": "101", "key": "PA-11", "fields": {
            "created": at, "status": {"id": "3"}, "resolution": None,
            "issuetype": {"name": "Story"}, "summary": "Long history",
        }}
        changes = [{"id": str(seq), "created": at, "items": [{"field": "status"}]}
                   for seq in range(1, 12)]
        replies = [
            {"id": "10006"}, {"issues": [issue], "isLast": True},
            {"startAt": 0, "total": 11, "values": changes[:10]},
            {"startAt": 10, "total": 11, "values": changes[10:]},
            {"startAt": 0, "total": 0, "comments": []},
        ]
        client.get.side_effect = replies
        with patch.dict(inventory.JIRA_PROJECTS, {"PA": "10006"}, clear=True):
            result = inventory.jira(client)
            self.assertIn("11/status", result["PA"]["task"]["101"]["events"])
            path = "/rest/api/3/issue/101/changelog"
            self.assertEqual(
                [(call.args[0], call.kwargs["query"]) for call in client.get.call_args_list[2:4]],
                [(path, {"startAt": 0, "maxResults": 10}), (path, {"startAt": 10, "maxResults": 10})],
            )
            replies[3] = {"startAt": 10, "total": 11, "values": []}
            client.get.side_effect = replies
            with self.assertRaisesRegex(inventory.StandError, "empty non-final page"):
                inventory.jira(client)

    def test_dc_collection_preserves_context_and_detects_wrong_offset(self):
        client = Mock(url="https://example.test/wiki")
        path = "/rest/api/content"
        client.get.side_effect = [
            {"start": 0, "size": 1, "results": ["one"], "_links": {
                "next": "https://another.test/wiki/rest/api/content?start=1"}},
            {"start": 1, "size": 1, "results": ["two"], "_links": {}},
        ]
        self.assertEqual(list(inventory.offset_pages(client, path, "results", dc=True)), ["one", "two"])
        self.assertEqual(client.get.call_args.args, (path,))
        self.assertEqual(client.get.call_args.kwargs["query"]["start"], 1)
        client.get.side_effect = [{"start": 0, "size": 1, "results": ["one"], "_links": {
            "next": "/rest/api/content?start=3"}}]
        with self.assertRaisesRegex(inventory.StandError, "next offset"):
            list(inventory.offset_pages(client, path, "results", dc=True))

    def test_github_accepts_loaded_pr_states_and_preserves_identity(self):
        from test_github_deploy import fixture, manage

        expected = fixture()
        pulls = expected["repositories"]["cp89-org-a"]["pulls"]
        pulls[0].update(state="closed", merged=True, reviews=[{"id": 23}])
        pulls.append({**copy.deepcopy(pulls[0]), "id": 42, "number": 2, "state": "open", "merged": False, "draft": True})
        current = copy.deepcopy(expected)
        current["repositories"]["cp89-org-a"]["pulls"][1]["comments"].append(
            {"id": 99, "created_at": "later", "author": "bot", "body": "probe"})
        self.assertEqual(manage.reset_plan(expected, current, {"bot"}), [
            ("DELETE", "repos/craftpulse-mvp/cp89-org-a/issues/comments/99", None)])
        current["repositories"]["cp89-org-a"]["pulls"][0]["created_at"] = "different"
        with self.assertRaisesRegex(RuntimeError, "identity"):
            manage.reset_plan(expected, current, {"bot"})

    def test_sonar_checkpoint_includes_revisions_and_issues(self):
        from stand_sources import demo_sonar_state, fingerprint

        client = Mock()
        analyses = {"paging": {"pageIndex": 1, "total": 2}, "analyses": [
            {"key": "a", "revision": "one", "date": "first"},
            {"key": "b", "revision": "two", "date": "second"},
        ]}
        issues = {"paging": {"pageIndex": 1, "total": 1}, "issues": [
            {"key": "id", "project": "fixture", "component": "fixture:file.go", "rule": "rule",
             "status": "OPEN", "line": 1},
        ]}
        client.get.side_effect = [analyses, issues]
        before = demo_sonar_state(client, "fixture")
        self.assertEqual(before["analyses"]["b"][1], "two")
        self.assertIn("id", before["issues"])
        for original, field in ((analyses, "revision"), (issues, "status")):
            with self.subTest(field=field), patch.dict(next(value for value in original.values()
                                                           if isinstance(value, list))[0], {field: "changed"}):
                client.get.side_effect = [analyses, issues]
                self.assertNotEqual(fingerprint(before), fingerprint(demo_sonar_state(client, "fixture")))

    def test_jira_part_preserves_model_observation_time_after_as_of(self):
        jira_dir = ROOT / "demo-dataset" / "jira-cloud"
        spec = importlib.util.spec_from_file_location("jira_dataset_load", jira_dir / "load.py")
        loader = importlib.util.module_from_spec(spec)
        with patch.object(sys, "path", [str(jira_dir), *sys.path]):
            spec.loader.exec_module(loader)
        event_time = {"utc": "2026-01-02T12:00:00Z", "original_offset": "Z"}
        late_time = {"utc": "2026-01-03T12:00:00Z", "original_offset": "Z"}
        read_time = {"utc": "2026-03-01T00:00:00Z", "original_offset": "Z"}
        model = {
            "projects": [{"key": "PA", "organization_id": "org-1", "instance_id": "jira-cloud-1"}],
            "period": {"from": "2026-01-01T00:00:00Z", "to": "2026-02-01T00:00:00Z"},
            "as_of": "2026-02-01T00:00:00Z",
        }
        evidence = {
            "status": "verified", "source_url": "https://example.test", "edition": "Cloud", "version": "1",
            "projects": [{"key": "PA", "jql": "tasks", "project_inventory_jql": "all",
                          "issue_page_sizes": [1], "project_inventory_page_sizes": [1],
                          "issues": [{"dataset_id": "task-1", "id": "101", "events": [
                              {"dataset_id": "event-1", "native_id": "101/created", "event_time": event_time,
                               "observed_time": read_time, "model_observed_time": None},
                              {"dataset_id": "event-2", "native_id": "102", "event_time": event_time,
                               "observed_time": read_time, "model_observed_time": late_time},
                          ]}]}],
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "evidence.json"
            source.write_text(json.dumps(evidence), encoding="utf-8")
            loader.source_parts(root, source, evidence, model, jira_dir / "stand.json")
            part = json.loads((root / "jira-org-1.json").read_text(encoding="utf-8"))
        self.assertEqual([row["observed_time"] for row in part["objects"]], [event_time, event_time, late_time])
        self.assertEqual(evidence["projects"][0]["issues"][0]["events"][0]["observed_time"], read_time)

    def test_reset_preflights_scopes_and_runs_source_verification_last(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = root / "manifest.json"
            scopes = root / "scopes.json"
            manifest.write_bytes(b"dataset manifest")
            scopes.write_bytes(b"recorded scopes")
            snapshot = root / "snapshot"
            snapshot.mkdir()
            checkpoint = {"dataset": {"manifest_sha256": sha256(manifest.read_bytes()).hexdigest()}}
            checkpoint_data = json.dumps(checkpoint).encode()
            (snapshot / "checkpoint.json").write_bytes(checkpoint_data)
            identity = root / "identity"
            identity.touch()
            restore_dc = root / "restore-dc"
            restore_dc.touch(mode=0o700)
            args = ["reset.py", "--manifest", str(manifest), "--snapshot", str(snapshot),
                    "--checkpoint-sha256", sha256(checkpoint_data).hexdigest(), "--identity", str(identity),
                    "--scopes", str(scopes), "--restore-confluence", str(restore_dc), "--apply"]
            inventory_data = {"scopes_sha256": sha256(scopes.read_bytes()).hexdigest()}
            with (patch.object(sys, "argv", args), patch.object(reset, "read_manifest",
                   return_value=({}, inventory_data)), patch.object(reset, "run_steps", return_value=0) as run):
                self.assertEqual(reset.main(), 0)
                steps = dict(run.call_args.args[0])
                self.assertEqual(list(steps), ["stand", "confluence_dc", "github", "verify"])
                self.assertIn("--defer-github", steps["stand"])
                self.assertIn("reset-github", steps["github"])
                self.assertEqual(steps["confluence_dc"], [str(restore_dc)])
                self.assertIn("verify", steps["verify"])
                run.reset_mock()
                scopes.write_bytes(b"changed scopes")
                with self.assertRaisesRegex(inventory.StandError, "source scopes differ"):
                    reset.main()
                run.assert_not_called()

    def test_reset_records_verifier_failure_after_restore_steps(self):
        with contextlib.redirect_stdout(io.StringIO()) as output, patch.object(reset.subprocess, "run") as run:
            run.side_effect = [Mock(returncode=code) for code in (0, 0, 0, 1)]
            steps = [(name, [name]) for name in ("stand", "confluence_dc", "github", "verify")]
            self.assertEqual(reset.run_steps(steps), 1)
        self.assertEqual([call.args[0] for call in run.call_args_list], [argv for _, argv in steps])
        last = json.loads(output.getvalue().splitlines()[-1])
        self.assertEqual((last["step"], last["exit_code"]), ("verify", 1))

    def test_reset_stops_on_failure_and_records_step_times(self):
        with contextlib.redirect_stdout(io.StringIO()) as output, patch.object(reset.subprocess, "run") as run:
            run.side_effect = [Mock(returncode=0), Mock(returncode=1)]
            steps = [("stand", ["stand"]), ("confluence_dc", ["dc"]), ("verify", ["verify"])]
            self.assertEqual(reset.run_steps(steps), 1)
        rows = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([(row["step"], row["exit_code"]) for row in rows], [("stand", 0), ("confluence_dc", 1)])
        self.assertTrue(all(row["started_at"] <= row["finished_at"] for row in rows))

    def test_scan_finds_literal_in_archive_without_printing_it(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(check_secrets.subprocess, "run") as run:
            root = Path(directory)
            bundle = root / "bundle"
            bundle.mkdir()
            secret = b"simulation-value"
            values = root / "values"
            values.write_bytes(secret + b"\n")
            with tarfile.open(bundle / "import.tar.gz", "w:gz") as archive:
                entry = tarfile.TarInfo("records.jsonl")
                entry.size = len(secret)
                archive.addfile(entry, io.BytesIO(secret))
            run.return_value = Mock(returncode=0)
            with contextlib.redirect_stdout(io.StringIO()) as output:
                self.assertEqual(check_secrets.verify(bundle, [], [values], "scanner"), 1)
            self.assertNotIn(secret.decode(), output.getvalue())
            self.assertEqual(json.loads(output.getvalue())["files_with_known_values"], 1)
