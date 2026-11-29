#!/usr/bin/env python3
"""Scan the clean demo bundle and public snapshot metadata without printing matches."""

import argparse
import base64
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile


MAX_BYTES = 128 * 1024 * 1024
MARKER = base64.urlsafe_b64encode(sha256(b"craftpulse fixture marker, not a credential").digest())[:32]


def files(root):
    if not root.is_dir():
        raise ValueError("missing dataset directory")
    for directory, subdirectories, names in os.walk(root):
        if any((Path(directory) / name).is_symlink() for name in subdirectories):
            raise ValueError("dataset contains a directory symlink")
        for name in names:
            yield Path(directory) / name


def read(stream):
    data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("secret scan input exceeds size limit")
    return data


def contents(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("secret scan requires regular files")
    yield os.fsencode(path.name)
    with path.open("rb") as stream:
        yield read(stream)
    if path.name.endswith(".tar.gz"):
        total = 0
        with tarfile.open(path, "r|gz") as archive:
            for entry in archive:
                if entry.isdir():
                    continue
                if not entry.isfile():
                    raise ValueError("import package contains a nonregular entry")
                total += entry.size
                if total > MAX_BYTES:
                    raise ValueError("import package exceeds scan size limit")
                yield os.fsencode(entry.name)
                with archive.extractfile(entry) as stream:
                    yield read(stream)


def verify(bundle, metadata, values, executable):
    if any(item.resolve().is_relative_to(bundle.resolve()) for item in values):
        raise ValueError("secret value files belong outside the dataset")
    known = set()
    for path in values:
        known.update(filter(None, path.read_bytes().splitlines()))
    if values and not known:
        raise ValueError("secret value files are empty")
    inputs = [bundle, *metadata]
    file_paths = [*files(bundle), *metadata]
    literal_hits = 0
    for path in file_paths:
        found = False
        for chunk in contents(path):
            found |= any(secret in chunk for secret in known)
        literal_hits += found

    detected = 0
    with tempfile.TemporaryDirectory(prefix="cp107-scan-") as directory:
        config = Path(directory) / "rules.toml"
        base_config = (
            '[extend]\nuseDefault = true\n[[allowlists]]\nregexTarget = "secret"\nregexes = ['
            + json.dumps("^" + re.escape(MARKER.decode("ascii")) + "$") + ']\n'
        )
        for target in inputs:
            rules = base_config
            if target in metadata and target.name == "manifest.json":
                # Pinned public Jenkins plugin versions can match generic-api-key.
                plugin_file = Path(__file__).resolve().parents[1] / "deploy/jenkins/plugins.txt"
                plugins = [line.split(":", 1) for line in plugin_file.read_text().splitlines()
                           if line and not line.startswith("#")]
                patterns = [r"^\s*" + re.escape(json.dumps(name)) + r":\s*"
                            + re.escape(json.dumps(version)) + r",?\s*$" for name, version in plugins]
                rules += '[[allowlists]]\nregexTarget = "line"\nregexes = ' + json.dumps(patterns) + '\n'
            config.write_text(rules, encoding="utf-8")
            result = subprocess.run(
                [executable, "dir", "--config", str(config), "--redact=100", "--exit-code=10",
                 "--max-archive-depth=2", "--max-target-megabytes=128", "--", str(target.resolve())],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False,
            )
            if result.returncode not in (0, 10):
                raise ValueError("Gitleaks scan failed")
            detected += result.returncode == 10
    print(json.dumps({"files_with_known_values": literal_hits, "scan_targets_with_findings": detected,
                      "known_values_checked": bool(known)}))
    return int(bool(literal_hits or detected))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--snapshot", type=Path)
    parser.add_argument("--secret-values", type=Path, action="append", default=[])
    parser.add_argument("--gitleaks", default="gitleaks")
    args = parser.parse_args()
    metadata = []
    if args.snapshot:
        metadata = [args.snapshot / name for name in ("checkpoint.json", "manifest.json")]
    return verify(args.bundle, metadata, args.secret_values, args.gitleaks)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, tarfile.TarError) as error:
        sys.exit(f"Secret scan failed ({type(error).__name__})")
