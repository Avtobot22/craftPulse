#!/usr/bin/env python3
"""Restore the dataset and run the step 0 source checks."""

import argparse
import fcntl
from datetime import datetime, timezone
from hashlib import file_digest
import json
import os
from pathlib import Path
import subprocess
import sys
import time

from verify_sources import check_scopes, read_manifest
from source_inventory import ROOT, StandError, require


def run_steps(steps):
    for name, argv in steps:
        started = datetime.now(timezone.utc)
        clock = time.monotonic()
        code = 1
        try:
            # Only the verifier emits JSONL. Operator restore scripts own their logs.
            is_hook = name in {"confluence_dc", "jira_cloud"}
            stdout = subprocess.DEVNULL if is_hook else (None if name == "verify" else sys.stderr)
            code = subprocess.run(argv, stdout=stdout, stderr=subprocess.DEVNULL if is_hook else None,
                                  check=False).returncode
        finally:
            print(json.dumps({"step": name, "started_at": started.isoformat(),
                              "finished_at": datetime.now(timezone.utc).isoformat(),
                              "seconds": round(time.monotonic() - clock, 3), "exit_code": code}), flush=True)
        if code:
            return 1
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--snapshot", type=Path, required=True)
    parser.add_argument("--checkpoint-sha256", required=True)
    parser.add_argument("--identity", type=Path, required=True)
    parser.add_argument("--scopes", type=Path, required=True)
    parser.add_argument("--inventory", type=Path, default=Path("source-inventory.json"))
    for source in ("jira", "confluence"):
        parser.add_argument("--restore-" + source, type=Path, required=True,
                            help=f"operator-managed restore executable for {source}")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    require(args.apply, "reset requires --apply")
    require(args.identity.is_file(), "age identity file is missing")
    for executable in (args.restore_jira, args.restore_confluence):
        require(executable.is_file() and os.access(executable, os.X_OK), "restore executable is missing")
    _, inventory = read_manifest(args.manifest, args.inventory)
    check_scopes(args.scopes.read_bytes(), inventory)
    checkpoint_path = args.snapshot / "checkpoint.json"
    with checkpoint_path.open("rb") as stream:
        require(file_digest(stream, "sha256").hexdigest() == args.checkpoint_sha256,
                "snapshot checkpoint SHA-256 differs")
        stream.seek(0)
        dataset = json.load(stream).get("dataset", {})
    with args.manifest.open("rb") as stream:
        require(file_digest(stream, "sha256").hexdigest() == dataset.get("manifest_sha256"),
                "snapshot belongs to a different dataset manifest")
    snapshot = [sys.executable, str(ROOT / "deploy/stand/snapshot/stand_snapshot.py")]
    common = ["--snapshot", str(args.snapshot), "--checkpoint-sha256", args.checkpoint_sha256,
              "--identity", str(args.identity), "--apply"]
    verify = [sys.executable, str(Path(__file__).with_name("verify_sources.py")), "verify",
              "--manifest", str(args.manifest), "--scopes", str(args.scopes),
              "--inventory", str(args.inventory)]
    os.umask(0o077)
    with (args.snapshot.resolve().parent / ".dataset-reset.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return run_steps([
            ("stand", [*snapshot, "restore", *common, "--defer-github"]),
            ("confluence_dc", [str(args.restore_confluence.resolve())]),
            ("github", [*snapshot, "reset-github", *common]),
            ("jira_cloud", [str(args.restore_jira.resolve())]),
            ("verify", verify),
        ])


if __name__ == "__main__":
    try:
        sys.exit(main())
    except StandError as error:
        sys.exit(str(error))
    except BlockingIOError:
        sys.exit("Another dataset reset is in progress")
    except (ValueError, KeyError, TypeError, OSError) as error:
        sys.exit(f"Dataset reset failed ({type(error).__name__})")
