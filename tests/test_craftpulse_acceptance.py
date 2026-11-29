"""Offline checks of the MVP-06 evidence verifier."""

import io
import json
from pathlib import Path
import sys
import tarfile
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deploy/stand/craftpulse-ci"))
import acceptance
sys.path.pop(0)


class AcceptanceTests(unittest.TestCase):
    def setUp(self):
        root = TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.root = Path(root.name)

    def write_json(self, name, data):
        path = self.root / name
        path.write_text(json.dumps(data))
        return path

    def test_marker_in_archive_and_across_chunks(self):
        fragment = acceptance.MARKER[4:12]
        with patch.object(acceptance, "CHUNK", 10):
            self.assertEqual((False, 15), acceptance.scan_stream(io.BytesIO(b"8 spaced" + fragment[1:])))
            self.assertEqual((True, 16), acceptance.scan_stream(io.BytesIO(b"before: " + fragment)))
            escaped = b"".join(f"\\u00{byte:02x}".encode() for byte in fragment)
            self.assertEqual((True, 48), acceptance.scan_stream(io.BytesIO(escaped)))
        files = {mode: [self.root / (mode + ".log")] for mode in acceptance.MARKER_SOURCES}
        files["packages"] = [self.root / "package.tar.gz"]
        for mode, paths in files.items():
            if mode != "packages":
                paths[0].write_bytes(b"verified export")
        with tarfile.open(files["packages"][0], "w:gz") as archive:
            member = tarfile.TarInfo("reports/report.json")
            member.size = len(fragment)
            archive.addfile(member, io.BytesIO(fragment))
        evidence, ok = acceptance.scan_sources(SimpleNamespace(**files))
        self.assertFalse(ok)
        self.assertEqual(1, evidence["sources"]["packages"]["files_with_matches"])
        self.assertNotIn(fragment.decode(), json.dumps(evidence))

    def test_fixture_jobs_use_only_pinned_images(self):
        digest = "sha256:" + "1" * 64
        names = {*acceptance.SUITES, "gitleaks-default"}
        images = {"craftpulse-ci-" + name: "ghcr.io/avtobot22/craftpulse-ci-" + name + "@" + digest
                  for name in names}
        images["craftpulse-ci"] = "ghcr.io/avtobot22/craftpulse-ci@" + digest
        manifest = self.write_json("release.json", {
            "commit_sha": "2" * 40, "schema_version": 1, "images": images,
            "ci_profiles": dict.fromkeys(names),
            "trivy_database": {"version": "2@" + digest, "published_at": "2026-11-01T00:00:00Z",
                               "oci_reference": "ghcr.io/aquasecurity/trivy-db@" + digest},
        })
        jobs, ok = acceptance.fixture_jobs(SimpleNamespace(
            release=manifest, helper_image="registry.gitlab.com/gitlab-org/gitlab-runner/gitlab-runner-helper@" + digest))
        self.assertTrue(ok)
        self.assertEqual(len(acceptance.SUITES), len(jobs))
        for job in jobs.values():
            self.assertEqual("never", job["image"]["pull_policy"])
            self.assertIn("@sha256:", job["image"]["name"])
            self.assertEqual({"GIT_STRATEGY": "none"}, job["variables"])

    def test_rejection_requires_reason_and_unchanged_result(self):
        reason = "invalid_report"
        receipt_id = "0193a5b0-5858-7000-8000-000000000002"
        trace = self.root / "trace"
        trace.write_text(f"receipt {receipt_id}: partial\nrecords: 1 total\nreason: {reason}\n")
        args = SimpleNamespace(reason=reason, trace=trace,
                               receipt=self.write_json("receipt.json", {"id": receipt_id, "channel": "ci",
                                   "status": "partial", "rejected_count": 1, "reason_code": reason}),
                               records=self.write_json("records.json", {"data": [
                                   {"outcome": "rejected", "reason_code": reason}], "next_cursor": None}),
                               before=self.write_json("before.json", {"executions": 4}),
                               after=self.write_json("after.json", {"executions": 4}))
        self.assertTrue(acceptance.verify_rejection(args)[1])
        args.after = self.write_json("after.json", {"executions": 3})
        trace.write_text(f"receipt {receipt_id}: partial\n")
        evidence, ok = acceptance.verify_rejection(args)
        self.assertFalse(ok)
        self.assertFalse(evidence["checks"]["previous_result"])
        self.assertFalse(evidence["checks"]["log"])

    def test_report_parity_uses_rows_and_preserves_duplicates(self):
        sha = "2" * 40
        facts = {"sha": sha, "findings": [{"line": 1}, {"line": 2}], "executions": [{"case": "a"}],
                 "coverage": [{"path": "main.go", "lines": 3}]}
        args = SimpleNamespace(sha=sha, ci=self.write_json("ci.json", {"channel": "ci", **facts}),
                               universal=self.write_json("import.json", {"channel": "import", **facts,
                                   "findings": list(reversed(facts["findings"]))}))
        self.assertTrue(acceptance.compare_reports(args)[1])
        args.universal = self.write_json("import.json", {"channel": "import", **facts,
                                         "findings": [{"line": 1}, {"line": 1}]})
        self.assertFalse(acceptance.compare_reports(args)[1])

    def test_mr_timing_rejects_downloads_and_clean_timeout(self):
        sha, digest, rules = "a" * 40, "sha256:" + "b" * 64, "c" * 64
        profile = "go-default"
        versions = {"golangci-lint": "2.15.0", "jscpd": "4.0.9", "lizard": "1.17.31"}
        pipeline = {"id": 20, "project_id": 13, "sha": sha, "source": "merge_request_event"}
        release = self.write_json("release.json", {"commit_sha": "d" * 40,
            "images": {"craftpulse-ci-go-default": "ghcr.io/avtobot22/craftpulse-ci-go-default@" + digest},
            "rule_hashes": {profile: rules}, "ci_tool_versions": versions})

        def sample(job_id, duration, exit_class, completeness):
            job = self.write_json(f"job-{job_id}.json", {"id": job_id, "pipeline": pipeline,
                "commit": {"id": sha}, "runner": {"id": 3}, "status": "success",
                "duration": duration, "queued_duration": 8})
            tool = {"profile_id": profile,
                    "rules_hash": rules, "profile_image_digest": digest, "report_kind": "code",
                    "mode": "builtin", "sha": sha,
                    "ci": {"provider": "gitlab", "project_native_id": "13", "run_native_id": "20",
                           "job_native_id": str(job_id)}, "exit_class": exit_class,
                    "completeness": completeness, "reports": (
                        [{"file": {"sha256": rules}}] if completeness == "complete" else [])}
            tools = [{**tool, "producer": producer, "producer_version": version}
                     for producer, version in versions.items()]
            manifest = self.write_json(f"scan-{job_id}.json", {"tools": tools})
            trace = self.root / f"trace-{job_id}"
            trace.write_text("Using effective pull policy of [never] for container\n")
            return [job, manifest, trace]

        args = SimpleNamespace(release=release, pipeline=self.write_json("pipeline.json", pipeline),
                               runner=3, lines=19900, sha=sha, profile=profile,
                               normal=[sample(job, 299.5, "findings", "complete") for job in (1, 3, 4)],
                               short=sample(2, 6.0, "timeout", "partial"))
        evidence, ok = acceptance.timing(args)
        self.assertTrue(ok)
        self.assertEqual(8, evidence["normal"][0]["queue_seconds"])
        args.short = sample(2, 6.0, "success", "complete")
        self.assertFalse(acceptance.timing(args)[1])
        args.short = sample(2, 6.0, "timeout", "partial")
        manifest = args.normal[0][1]
        tools = json.loads(manifest.read_text())["tools"]
        for incomplete in (tools[:1], [tools[0], tools[0], tools[1]]):
            manifest.write_text(json.dumps({"tools": incomplete}))
            with self.assertRaisesRegex(ValueError, "each code tool"):
                acceptance.timing(args)
        manifest.write_text(json.dumps({"tools": tools}))
        args.normal[0][2].write_text("Using effective pull policy of [always] for container\n")
        with self.assertRaisesRegex(ValueError, "prewarmed"):
            acceptance.timing(args)

    def test_metrics_require_all_ids_and_zero_differences(self):
        rows = [{"metric_id": metric} for metric in sorted(acceptance.REQUIRED_METRICS)]
        expected = self.write_json("expected.json", {"records": rows})
        actual = self.write_json("actual.json", {"records": list(reversed(rows))})
        args = SimpleNamespace(dataset=self.root / "dataset", pair=[(expected, actual)])
        with patch.object(acceptance.subprocess, "run") as run:
            run.return_value = SimpleNamespace(returncode=0, stdout="differences: 0\n")
            self.assertTrue(acceptance.metric_comparison(args)[1])
            self.assertEqual("compare", run.call_args.args[0][1])
            expected.write_text(json.dumps({"records": rows[1:]}))
            evidence, ok = acceptance.metric_comparison(args)
            self.assertFalse(ok)
            self.assertEqual([rows[0]["metric_id"]], evidence["missing_metrics"])
