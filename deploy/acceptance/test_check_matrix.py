import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import check_matrix as matrix


BUILD = "a" * 40
AS_OF = "2026-12-01T00:00:00Z"


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


class AcceptanceMatrixTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.workspace = Path(temporary.name)
        self.root = self.workspace / "evidence"
        self.root.mkdir()
        self.secrets = self.workspace / "secret-values"
        self.secrets.write_text("fixture-only-credential\n", encoding="utf-8")

        image_names = ("craftpulse-server", "craftpulse-frontend", "craftpulse-ci", "craftpulse-adapter-git")
        images = {name: f"example.test/{name}@sha256:{'c' * 64}" for name in image_names}
        release = {"commit_sha": BUILD, "images": images, "ci_tool_versions": {"example-tool": "1.2.3"}}
        write_json(self.root / "release-manifest.json", release)
        self.stand = {"craftpulse": release, "runtime_images": {
            "craftpulse-product-server-1": images["craftpulse-server"],
            "craftpulse-product-worker-1": images["craftpulse-server"],
            "craftpulse-product-frontend-1": images["craftpulse-frontend"],
        }}
        write_json(self.root / "stand-manifest.json", self.stand)
        write_json(self.root / "dataset-manifest.json", {"as_of": AS_OF})
        write_json(self.root / "installation-protocol.json", {"release_sha": BUILD, "outcome": "passed"})
        self.hashes = {name: matrix.digest(self.root / f"{name}-manifest.json") for name in matrix.MANIFESTS}

        for requirement in matrix.REQUIREMENTS:
            self.write_package(requirement)

    def write_package(self, requirement, **overrides):
        package = self.root / "packages" / requirement
        package.mkdir(parents=True, exist_ok=True)
        report = package / "report.txt"
        report.write_text("Synthetic expected/actual check\n", encoding="utf-8")
        row = {
            "requirement": requirement,
            "build_id": BUILD,
            "manifest_sha256": self.hashes,
            "as_of": AS_OF,
            "evidence": [{"path": report.name, "sha256": matrix.digest(report)}],
            "outcome": "выполнено",
            "violations": [],
        }
        write_json(package / "row.json", row | overrides)
        return report

    def run_matrix(self, *extra):
        return subprocess.run(
            [sys.executable, matrix.__file__, "--evidence-dir", str(self.root),
             "--secret-file", str(self.secrets), *extra],
            check=False, text=True, encoding="utf-8", capture_output=True,
        )

    def test_reports_each_bad_row_then_accepts_corrected_bundle(self):
        self.write_package("AC-01", build_id="b" * 40)
        self.write_package("AC-02").write_text("changed", encoding="utf-8")
        path = self.write_package("AC-03").with_name("row.json")
        row = matrix.read_object(path)
        del row["as_of"]
        write_json(path, row)
        self.write_package("AC-04").unlink()
        self.write_package("AC-05", manifest_sha256={**self.hashes, "stand": "d" * 64})
        self.write_package("AC-06", outcome="не проверено", evidence=[])
        self.write_package("AC-07", outcome="не выполнено", violations=["expected and actual differ"])
        (self.root / "packages/AC-08/row.json").unlink()

        failed = self.run_matrix()
        self.assertEqual(failed.returncode, 1)
        self.assertIn("прежняя сборка", failed.stdout)
        self.assertIn("Нарушений при проверке пакетов: 8", failed.stdout)
        for message in (
            "AC-01: build ID отличается", "AC-02: свидетельство 1: SHA-256 свидетельства не совпадает",
            "AC-03: отсутствует корректный as-of", "AC-04: свидетельство 1: локальное свидетельство отсутствует",
            "AC-05: SHA-256 stand-manifest.json не совпадает", "AC-06: исход «не проверено»",
            "AC-07: исход «не выполнено»", "AC-08: нет записи пакета",
        ):
            self.assertIn(message, failed.stderr)
        for requirement in matrix.REQUIREMENTS[:8]:
            self.write_package(requirement)

        passed = self.run_matrix()
        self.assertEqual(passed.returncode, 0, passed.stderr)
        self.assertIn("Нарушений: 0.", passed.stderr)
        self.assertIn("совпадения со значениями стенда 0, шаблоны токенов 0", passed.stderr)
        actual_rows = [line for line in passed.stdout.splitlines() if line.startswith(("| AC-", "| NFR-"))]
        self.assertEqual(matrix.REQUIREMENTS, [line.split("|")[1].strip() for line in actual_rows])
        self.assertIn("`packages/AC-11/row.json`", passed.stdout)
        self.assertTrue(all(line.endswith(f"| выполнено | {AS_OF} |") for line in actual_rows))

    def test_uses_current_manifest_bytes_and_checks_installation_protocol(self):
        write_json(self.root / "dataset-manifest.json", {"as_of": AS_OF, "changed": True})
        write_json(self.root / "installation-protocol.json", {"release_sha": "b" * 40, "outcome": "passed"})
        failed = self.run_matrix()
        self.assertEqual(failed.returncode, 1)
        self.assertIn("NFR-09: SHA-256 dataset-manifest.json не совпадает", failed.stderr)
        self.assertIn("installation-protocol.json: требуется успешный выкат", failed.stderr)

    def test_release_metadata_cannot_substitute_for_running_images(self):
        images = self.stand["craftpulse"]["images"]
        runtime = self.stand["runtime_images"]
        runtime.update({
            "craftpulse-profile-d-api-1": images["craftpulse-server"],
            "craftpulse-profile-d-worker-1": images["craftpulse-server"],
            "craftpulse-profile-d-nginx-1": images["craftpulse-frontend"],
            "craftpulse-profile-d-adapter-git-1": images["craftpulse-adapter-git"],
        })
        stand_file = self.root / "stand-manifest.json"
        write_json(stand_file, self.stand)
        errors = []
        matrix.load_metadata(self.root, errors)
        self.assertEqual(errors, [])

        del runtime["craftpulse-profile-d-worker-1"]
        runtime["craftpulse-profile-d-adapter-git-1"] = images["craftpulse-server"]
        write_json(stand_file, self.stand)
        failed = self.run_matrix()
        self.assertEqual(failed.returncode, 1)
        self.assertIn("digest craftpulse-profile-d-worker-1 отсутствует или отличается", failed.stderr)
        self.assertIn("digest craftpulse-profile-d-adapter-git-1 отсутствует или отличается", failed.stderr)

        del self.stand["runtime_images"]
        write_json(stand_file, self.stand)
        missing = self.run_matrix()
        self.assertEqual(missing.returncode, 1)
        self.assertIn("требуется runtime_images", missing.stderr)

    def test_profile_d_requires_running_git_adapter(self):
        images = self.stand["craftpulse"]["images"]
        self.stand["runtime_images"] = {
            "craftpulse-profile-d-api-1": images["craftpulse-server"],
            "craftpulse-profile-d-worker-1": images["craftpulse-server"],
            "craftpulse-profile-d-nginx-1": images["craftpulse-frontend"],
        }
        stand_file = self.root / "stand-manifest.json"
        write_json(stand_file, self.stand)
        self.hashes["stand"] = matrix.digest(stand_file)
        for requirement in matrix.REQUIREMENTS:
            self.write_package(requirement)

        failed = self.run_matrix()
        self.assertEqual(failed.returncode, 1, failed.stderr)
        self.assertIn("digest craftpulse-profile-d-adapter-git-1 отсутствует или отличается", failed.stderr)
        self.assertIn("Нарушений: 1.", failed.stderr)

    def test_secret_scan_redacts_known_values_and_token_patterns(self):
        secret = 'quote"and-backslash\\-fixture'
        token = "ghp_" + "x" * 36
        self.secrets.write_text(f"{secret}\n", encoding="utf-8")
        write_json(self.root / "extra.json", {"data": secret})
        (self.root / f"{token}.txt").touch()
        failed = self.run_matrix()
        self.assertEqual(failed.returncode, 1)
        self.assertEqual(failed.stdout, "")
        self.assertIn("совпадения со значениями стенда 1, шаблоны токенов 1", failed.stderr)
        self.assertNotIn("fixture", failed.stderr)
        self.assertNotIn(token, failed.stderr)

    def test_rejects_binary_files_and_references_outside_package(self):
        binary = self.root / "trace.zip"
        binary.write_bytes(b"PK\x03\x04\x00\xff")
        failed = self.run_matrix()
        self.assertEqual(failed.returncode, 1)
        self.assertIn("Двоичных файлов в локальном каталоге: 1", failed.stderr)
        binary.unlink()

        self.write_package("AC-01", evidence=[{"path": "../../installation-protocol.json", "sha256": "d" * 64}])
        failed = self.run_matrix()
        self.assertEqual(failed.returncode, 1)
        self.assertIn("AC-01: свидетельство 1: локальное свидетельство должно находиться внутри", failed.stderr)

    def test_downloads_and_hashes_external_evidence(self):
        external = self.workspace / "trace.zip"
        external.write_bytes(b"PK\x03\x04\x00\xff")
        bucket = "test-acceptance"
        key = f"{BUILD}/AC-11/trace.zip"
        self.write_package("AC-11", evidence=[{"path": f"s3://{bucket}/{key}", "sha256": matrix.digest(external)}])

        # Exercise the CLI transport without an AWS account or network.
        aws = self.workspace / "aws"
        aws.write_text(
            f"#!{sys.executable}\n"
            "from pathlib import Path\n"
            "import sys\n"
            f"assert sys.argv[1:-1] == ['s3api', 'get-object', '--bucket', {bucket!r},"
            f" '--key', {key!r}, '--no-cli-pager']\n"
            f"Path(sys.argv[-1]).write_bytes(Path({str(external)!r}).read_bytes())\n",
            encoding="utf-8",
        )
        aws.chmod(0o700)
        with patch.dict(os.environ, {"PATH": f"{self.workspace}{os.pathsep}{os.environ['PATH']}"}):
            passed = self.run_matrix("--evidence-bucket", bucket)
            self.assertEqual(passed.returncode, 0, passed.stderr)

            external.write_bytes(b"changed")
            failed = self.run_matrix("--evidence-bucket", bucket)
            self.assertEqual(failed.returncode, 1)
            self.assertIn("AC-11: свидетельство 1: SHA-256 свидетельства не совпадает", failed.stderr)

            external.unlink()
            failed = self.run_matrix("--evidence-bucket", bucket)
            self.assertEqual(failed.returncode, 1)
            self.assertIn("AC-11: свидетельство 1: свидетельство отсутствует или недоступно", failed.stderr)


if __name__ == "__main__":
    unittest.main()
