#!/usr/bin/env python3
"""Warm the Docker daemon used by the project runner and report verified release inventory."""

import argparse
from datetime import datetime
import json
from pathlib import Path
import re
import subprocess
import sys


REGISTRY = "ghcr.io/avtobot22"
BASE = "craftpulse-ci"
TRIVY = "craftpulse-ci-trivy-default"
FIXTURE_PROFILES = ("go-default", "opengrep-default", "trivy-default",
                    "gitleaks-default", "git-markdown-openapi")
DIGEST = r"sha256:[0-9a-f]{64}"
HELPER = "registry.gitlab.com/gitlab-org/gitlab-runner/gitlab-runner-helper"
PLATFORM = "linux/amd64"


def release_inventory(manifest, helper):
    sha = manifest["commit_sha"]
    if manifest["schema_version"] != 1 or not re.fullmatch("[0-9a-f]{40}", sha):
        raise ValueError("Unsupported release manifest or commit SHA")
    profiles = manifest["ci_profiles"]
    if not set(FIXTURE_PROFILES) <= profiles.keys():
        raise ValueError("Release is missing profiles required by the Go fixture")
    names = [BASE, *sorted(f"{BASE}-{name}" for name in profiles)]
    images = {name: manifest["images"][name] for name in names}
    for name, ref in images.items():
        if not re.fullmatch(rf"{re.escape(REGISTRY)}/{BASE}(?:-[a-z0-9-]+)?@{DIGEST}", ref):
            raise ValueError(f"Image is not pinned to a release digest: {name}")
        if ref.partition("@")[0] != f"{REGISTRY}/{name}":
            raise ValueError(f"Image repository differs from release entry: {name}")
    if not re.fullmatch(rf"{re.escape(HELPER)}@{DIGEST}", helper):
        raise ValueError("GitLab helper image must be pinned by digest")
    db = {key: manifest["trivy_database"][key] for key in ("version", "published_at", "oci_reference")}
    if (not re.fullmatch(rf"[1-9][0-9]*@{DIGEST}", db["version"])
            or not re.fullmatch(rf"ghcr\.io/aquasecurity/trivy-db@{DIGEST}", db["oci_reference"])):
        raise ValueError("Trivy database metadata must identify the pinned release snapshot")
    timestamp(db["published_at"])
    return {"commit_sha": sha, "platform": PLATFORM, "images": images,
            "helper_image": helper, "trivy_database": db}


def timestamp(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("Trivy publication time must include a timezone")
    return parsed


def warm_image(ref):
    inspect = ["docker", "image", "inspect", "--format", "{{.Os}}/{{.Architecture}}", ref]
    local = subprocess.run(inspect, capture_output=True, text=True, check=False)
    if local.returncode != 0 or local.stdout.strip() != PLATFORM:
        subprocess.run(["docker", "pull", "--platform", PLATFORM, ref],
                       stdout=sys.stderr, check=True)
        if subprocess.check_output(inspect, text=True).strip() != PLATFORM:
            raise ValueError(f"Image is not available for {PLATFORM}: {ref}")


def verify_database(ref, expected):
    # The release image includes the database. Use the job's copy with networking disabled.
    output = subprocess.check_output(
        ["docker", "run", "--rm", "--platform", PLATFORM, "--pull=never", "--network", "none",
         ref, "sh", "-ec",
         'cd /opt/craftpulse/trivy/db; sha256sum trivy.db; cat craftpulse.json; cat metadata.json'],
        text=True,
    )
    checksum, _, metadata = output.partition("\n")
    metadata = metadata.lstrip()
    snapshot, end = json.JSONDecoder().raw_decode(metadata)
    details = json.loads(metadata[end:])
    digest = checksum.partition(" ")[0]
    published = timestamp(expected["published_at"])
    if (expected["version"] != f"{details['Version']}@sha256:{digest}"
            or snapshot["sha256"] != digest or snapshot["repository"] != expected["oci_reference"]
            or timestamp(details["UpdatedAt"]) != published
            or timestamp(snapshot["updated_at"]) != published):
        raise ValueError("Image database differs from the release manifest")


def prepare(manifest, helper):
    inventory = release_inventory(manifest, helper)
    for ref in (*inventory["images"].values(), helper):
        warm_image(ref)
    verify_database(inventory["images"][TRIVY], inventory["trivy_database"])
    return inventory


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--helper-image", required=True)
    args = parser.parse_args()
    try:
        inventory = prepare(json.loads(args.manifest.read_text()), args.helper_image)
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"Runner preparation failed: {exc}\n")
    print(json.dumps(inventory, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
