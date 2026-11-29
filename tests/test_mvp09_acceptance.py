"""Checks for evidence validation used by MVP-09-T20."""

import importlib.util
from hashlib import sha256
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "deploy/source-checks/mvp09_acceptance.py"
SPEC = importlib.util.spec_from_file_location("mvp09_acceptance", SCRIPT)
acceptance = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(acceptance)


def fixture_marker_manifest():
    return {"secret_marker": {
        "pattern": "fixture-[a-f0-9]{4}",
        "value_sha256": sha256(b"fixture-cafe").hexdigest(),
        "parts": [
            {"offset": 8, "length": 4, "pattern": "[a-f0-9]{4}", "sha256": sha256(b"cafe").hexdigest()},
        ],
    }}


class MVP09AcceptanceTest(unittest.TestCase):
    def setUp(self):
        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)

    def json_file(self, name, value):
        path = self.root / name
        path.write_text(json.dumps(value), encoding="utf-8")
        return path

    def comparison(self):
        before = [
            {"key": ["document", "123", "1"], "revision": "1"},
            {"key": ["document", "234", "3"], "revision": "3"},
        ]
        after = before + [{"key": ["document", "123", "2"], "revision": "2"}]
        phases = {phase: {"pages": 1, "rows": list(reversed(after))} for phase in acceptance.PHASES}
        phases["backfill"] = {"pages": 2, "rows": before}
        args = SimpleNamespace(
            adapter="confluencedc", release_sha="a" * 40, source_version="9.2.4",
            before=self.json_file("before.json", before),
            after=self.json_file("after.json", after),
            captures=self.json_file("captures.json", phases),
        )
        return args, phases

    def test_reconciliation_accepts_all_five_phases_in_source_order_or_any_other_order(self):
        args, _ = self.comparison()
        self.assertTrue(acceptance.reconcile(args)["passed"])

    def test_reconciliation_rejects_missing_extra_and_duplicate_identities(self):
        args, phases = self.comparison()
        original = phases["replay-3"]["rows"]
        phases["replay-3"]["rows"] = original[1:] + [
            {**original[1], "revision": "wrong"},
        ]
        self.json_file("captures.json", phases)
        report = acceptance.reconcile(args)
        self.assertFalse(report["passed"])
        last = report["phases"]["replay-3"]
        self.assertEqual((last["missing"], last["extra"], last["duplicates"]), (1, 1, 1))

    def test_reconciliation_requires_pagination_and_all_three_replays(self):
        args, phases = self.comparison()
        phases["backfill"]["pages"] = 1
        self.json_file("captures.json", phases)
        with self.assertRaisesRegex(acceptance.InvalidEvidence, "insufficient completed pages"):
            acceptance.reconcile(args)
        del phases["replay-3"]
        self.json_file("captures.json", phases)
        with self.assertRaisesRegex(acceptance.InvalidEvidence, "three replay captures"):
            acceptance.reconcile(args)

    def test_faults_require_a_new_error_without_success_and_clean_recovery(self):
        def status(attempt, success, outcome="success", error=None):
            return {
                "connection_id": "fixture",
                "data_kinds": [
                    {"data_kind": "documents", "last_outcome": outcome, "last_error_code": error,
                     "last_attempt_at": attempt, "last_success_at": success, "watermark": success},
                    {"data_kind": "permissions", "last_success_at": None},
                ],
                "last_reconcile": {
                    "outcome": "complete", "started_at": attempt, "finished_at": attempt,
                    "expected_count": 2, "observed_count": 2, "missing_count": 0, "changed_count": 0,
                },
            }

        t0, t1, t2 = ("2026-11-29T12:00:0" + str(second) + "Z" for second in range(3))
        captures = {
            name: {
                "before": status(t0, t0), "failed": status(t1, t0, "error", error),
                "recovered": status(t2, t2),
            }
            for name, error in acceptance.GIT_FAULTS.items()
        }
        args = SimpleNamespace(
            adapter="git", release_sha="a" * 40, source_version="2.53.0",
            captures=self.json_file("faults.json", captures),
        )
        self.assertTrue(acceptance.faults(args)["passed"])
        captures["broken-connection"]["failed"]["data_kinds"][1]["last_success_at"] = t1
        captures["slow-clone"]["recovered"]["last_reconcile"]["missing_count"] = 1
        self.json_file("faults.json", captures)
        report = acceptance.faults(args)
        self.assertFalse(report["passed"])
        self.assertFalse(report["faults"]["broken-connection"]["checks"]["last_success_preserved"])
        self.assertFalse(report["faults"]["slow-clone"]["checks"]["recovery_reconciled"])

        stale = "2026-11-29T12:00:00.500Z"
        captures["slow-clone"]["recovered"] = status(stale, stale)
        captures["slow-clone"]["recovered"]["last_reconcile"]["finished_at"] = t2
        self.json_file("faults.json", captures)
        checks = acceptance.faults(args)["faults"]["slow-clone"]["checks"]
        self.assertFalse(checks["recovery_successful"])
        self.assertFalse(checks["recovery_reconciled"])

    def test_scan_handles_escaped_values_and_chunk_boundaries(self):
        marker = 'fixture-"ключ"'
        quoted = json.dumps(marker)[1:-1].encode()
        export = self.root / "export.txt"
        export.write_bytes(b"prefix" + quoted)
        result = acceptance.scan_file(export, acceptance.protected_variants([marker]), block_size=7)
        self.assertEqual(result, {"bytes": len(quoted) + 6, "outcome": "protected_value_present"})

    def test_scan_uses_fingerprints_for_overlapping_marker_fragments(self):
        matches = acceptance.marker_checks(fixture_marker_manifest())
        export = self.root / "export.txt"
        export.write_bytes(b"unrelated sha deaffabc")
        variants = acceptance.protected_variants(["other-value"])
        self.assertEqual(acceptance.scan_file(export, variants, matches)["outcome"], "clean")
        export.write_bytes(b"unrelated prefix 123cafe9")
        result = acceptance.scan_file(export, variants, matches, block_size=7)
        self.assertEqual(result["outcome"], "protected_value_present")

    def test_scan_rejects_leaks_missing_or_empty_exports_and_keeps_values_private(self):
        secret = "sample-private-value"
        protected = self.json_file("protected.json", [secret])
        manifest = self.json_file("manifest.json", fixture_marker_manifest())
        for name in acceptance.EXPORTS:
            (self.root / name).write_bytes(b"clean")
        (self.root / "api-responses.txt").unlink()
        (self.root / "worker-logs.jsonl").write_bytes(b"")
        (self.root / "core-dump.txt").write_text(secret, encoding="utf-8")
        report = self.root / "report.json"
        result = subprocess.run(
            ["python3", str(SCRIPT), "scan", "--exports", str(self.root),
             "--protected-values", str(protected), "--marker-manifest", str(manifest), "--report", str(report)],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 1)
        self.assertNotIn(secret, result.stderr)
        self.assertEqual(report.stat().st_mode & 0o777, 0o600)
        raw = report.read_text(encoding="utf-8")
        self.assertNotIn(secret, raw)
        scan = json.loads(raw)
        self.assertTrue(scan["wiki_marker_checked"])
        outcomes = scan["artifacts"]
        self.assertEqual(outcomes["api-responses.txt"]["outcome"], "unreadable")
        self.assertEqual(outcomes["worker-logs.jsonl"]["outcome"], "empty")
        self.assertEqual(outcomes["core-dump.txt"]["outcome"], "protected_value_present")
        self.assertEqual(outcomes["git-process-args.txt"]["outcome"], "clean")
        self.assertEqual(outcomes["confluencedc-logs.jsonl"]["outcome"], "unreadable")

    def test_scan_sonar_and_git_without_confluence_dc_inputs(self):
        protected = self.json_file("protected.json", ["sample-private-value"])
        for name in acceptance.EXPORTS:
            (self.root / name).write_bytes(b"clean")
        report = self.root / "report.json"
        result = subprocess.run(
            ["python3", str(SCRIPT), "scan", "--exports", str(self.root),
             "--protected-values", str(protected), "--report", str(report)],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        data = json.loads(report.read_text(encoding="utf-8"))
        self.assertTrue(data["passed"])
        self.assertFalse(data["wiki_marker_checked"])
        self.assertNotIn("confluencedc-logs.jsonl", data["artifacts"])

    def test_go_parser_requires_terminal_events_and_rejects_subtest_skips(self):
        events = [
            {"Action": "skip", "Test": "TestOne/child"},
            {"Action": "pass", "Test": "TestOne"},
            {"Action": "pass", "Test": "TestTwo"},
            {"Action": "pass", "Test": "TestTwo"},
            {"Action": "pass"},
        ]
        output = "\n".join(json.dumps(dict(event, Package=acceptance.APP)) for event in events)
        package, scenarios = acceptance.go_outcomes(output, ("TestOne", "TestTwo", "TestMissing"))
        self.assertEqual(package, "pass")
        self.assertEqual(scenarios, {"TestOne": "skip", "TestTwo": "duplicate", "TestMissing": "missing"})
