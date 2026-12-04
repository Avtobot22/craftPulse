"""Integration with a real Git object database, including an explicit rollback and follow-up."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend/internal/ci"))
import git_history_report as history


class GitHistoryTest(unittest.TestCase):
    def test_activity_evidence_and_revert(self):
        with (
            tempfile.TemporaryDirectory() as repo,
            patch.dict(
                os.environ,
                {
                    "GIT_AUTHOR_NAME": "Developer",
                    "GIT_COMMITTER_NAME": "Developer",
                    "GIT_AUTHOR_EMAIL": "dev@example.test",
                    "GIT_COMMITTER_EMAIL": "dev@example.test",
                },
            ),
        ):
            old = os.getcwd()
            os.chdir(repo)
            try:
                self.exercise_repository()
            finally:
                os.chdir(old)

    def exercise_repository(self):
        def git(*args):
            return subprocess.check_output(
                ["git", *args], text=True, stderr=subprocess.PIPE
            ).strip()

        git("init", "-q")
        Path(".craftpulse").mkdir()
        Path(".craftpulse/git-identities.json").write_text(
            json.dumps({"dev@example.test": {"kind": "human", "id": "person-1"}})
        )
        os.environ["GIT_COMMITTER_DATE"] = os.environ["GIT_AUTHOR_DATE"] = (
            "2026-03-01T10:00:00Z"
        )
        for name in ("app.go", "step.go"):
            Path(name).write_text("package app\n")
        git("add", ".")
        git("commit", "-qm", "Start")
        for day in range(10, 16):
            os.environ["GIT_COMMITTER_DATE"] = os.environ["GIT_AUTHOR_DATE"] = (
                f"2026-03-{day}T10:00:00Z"
            )
            for name in ("app.go", "step.go"):
                with open(name, "a") as source:
                    source.write(f"// change {day}\n")
            git("add", ".")
            git("commit", "-qm", "Update")
        original = git("rev-parse", "HEAD")
        git("revert", "--no-edit", original)
        reverted = git("rev-parse", "HEAD")
        report = history.history_report(
            ["app.go", "step.go"],
            {"app.go": 12, "step.go": 2},
            {"app.go": 45, "step.go": 20},
        )
        self.assertNotIn("fix", report["reverts"][0])
        self.assertEqual(original, report["reverts"][0]["original"])
        self.assertNotIn("dev@example.test", json.dumps(report))
        measures = {(r["id"], r["measure"], r["days"]): r for r in report["rows"]}
        self.assertEqual(1, measures["C21", "coupled_pairs", 90]["value"])
        self.assertEqual(
            1, measures["C21", "coupled_pairs", 90]["evidence"][0]["value"]
        )
        self.assertEqual(
            "app.go", measures["C20", "hotspots", 90]["evidence"][0]["path"]
        )
        self.assertEqual(8, measures["A01", "human", 30]["value"])
        self.assertEqual(2, measures["A02", "files", 30]["value"])
        git("commit", "--allow-empty", "-qm", "Repair\n\nFixes-Revert: " + reverted)
        fixed = history.history_report(["app.go"], {}, {})
        self.assertEqual(git("rev-parse", "HEAD"), fixed["reverts"][0]["fix"])
