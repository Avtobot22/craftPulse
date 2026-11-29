import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import call, patch


SCRIPT = Path(__file__).resolve().parents[1] / "deploy/stand/craftpulse-ci/prepare_runner.py"
SPEC = importlib.util.spec_from_file_location("prepare_runner", SCRIPT)
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)

IMAGE_DIGEST = "sha256:" + "a" * 64
DB_DIGEST = "b" * 64
HELPER = f"{runner.HELPER}@{IMAGE_DIGEST}"
DATE = "2026-11-20T08:00:00Z"
DB = {
    "version": f"2@sha256:{DB_DIGEST}",
    "oci_reference": f"ghcr.io/aquasecurity/trivy-db@{IMAGE_DIGEST}",
    "published_at": DATE,
}


class RunnerPreparationTests(unittest.TestCase):
    def manifest(self):
        profiles = (*runner.FIXTURE_PROFILES, "python-default", "js-default")
        names = [runner.BASE, *(f"{runner.BASE}-{profile}" for profile in profiles)]
        return {"schema_version": 1, "commit_sha": "1" * 40,
                "ci_profiles": dict.fromkeys(profiles),
                "images": {name: f"{runner.REGISTRY}/{name}@{IMAGE_DIGEST}" for name in names},
                "trivy_database": dict(DB)}

    def test_warms_all_release_profiles_and_helper_then_verifies_database(self):
        manifest = self.manifest()
        with patch.object(runner, "warm_image") as warm, patch.object(runner, "verify_database") as verify:
            record = runner.prepare(manifest, HELPER)
        self.assertEqual(record["images"], manifest["images"])
        self.assertEqual(record["trivy_database"], DB)
        self.assertEqual(warm.call_args_list, [call(ref) for ref in (*record["images"].values(), HELPER)])
        verify.assert_called_once_with(record["images"][runner.TRIVY], DB)

    def test_invalid_release_does_not_touch_docker(self):
        manifest = self.manifest()
        manifest["images"][runner.BASE] = f"{runner.REGISTRY}/{runner.BASE}:latest"
        with patch.object(runner, "warm_image") as warm:
            with self.assertRaisesRegex(ValueError, "not pinned"):
                runner.prepare(manifest, HELPER)
        warm.assert_not_called()

    def test_present_image_never_pulls(self):
        local = subprocess.CompletedProcess([], 0, "linux/amd64\n")
        with patch.object(runner.subprocess, "run", return_value=local) as run:
            runner.warm_image(HELPER)
        run.assert_called_once()
        self.assertEqual(run.call_args.args[0][:3], ["docker", "image", "inspect"])

    def test_cache_miss_pulls_pinned_platform(self):
        missing = subprocess.CompletedProcess([], 1, "")
        with patch.object(runner.subprocess, "run", side_effect=[missing, None]) as run:
            with patch.object(runner.subprocess, "check_output", return_value="linux/amd64\n"):
                runner.warm_image(HELPER)
        run.assert_called_with(["docker", "pull", "--platform", "linux/amd64", HELPER],
                               stdout=sys.stderr, check=True)

    def test_database_checked_offline_and_mismatch_rejected(self):
        snapshot = {"sha256": DB_DIGEST, "updated_at": DATE, "repository": DB["oci_reference"]}
        details = {"Version": 2, "UpdatedAt": DATE}
        image = self.manifest()["images"][runner.TRIVY]
        with patch.object(runner.subprocess, "check_output") as inspect:
            inspect.return_value = f"{DB_DIGEST}  trivy.db\n{json.dumps(snapshot)}\n{json.dumps(details)}\n"
            runner.verify_database(image, DB)
            self.assertEqual(inspect.call_args.args[0][:9],
                             ["docker", "run", "--rm", "--platform", "linux/amd64", "--pull=never",
                              "--network", "none", image])
            with self.assertRaisesRegex(ValueError, "differs"):
                runner.verify_database(image, {**DB, "published_at": "2026-11-21T08:00:00Z"})
