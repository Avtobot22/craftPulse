#!/usr/bin/env python3
"""Prepare GitLab rule suites and verify evidence from a restored MVP-02 stand."""

import argparse
import base64
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tarfile

from prepare_runner import DIGEST, release_inventory


ROOT = Path(__file__).resolve().parents[3]
SUITES = {
    "go-default": "code", "python-default": "code", "js-default": "code",
    "opengrep-default": "sast", "trivy-default": "trivy",
    "git-markdown-openapi": "docs",
}
CODE_LINTERS = {"go-default": "golangci-lint", "python-default": "ruff", "js-default": "eslint"}
MARKER_SOURCES = ("api", "victorialogs", "reports", "packages", "core")
REQUIRED_METRICS = {"C02", "C03", "C35", "I19", "I25", "I26", "D27",
                    *(f"S{index:02}" for index in range(1, 9))}
CHUNK = 1024 * 1024
FRAGMENT_LENGTH = 8
SCAN_OVERLAP = FRAGMENT_LENGTH * 6 - 1  # A JSON escape uses six bytes per character.
MARKER = base64.urlsafe_b64encode(hashlib.sha256(
    b"craftpulse fixture marker, not a credential").digest())[:32]
FRAGMENTS = re.compile(b"|".join(
    re.escape(MARKER[i:i + FRAGMENT_LENGTH]) for i in range(len(MARKER) - FRAGMENT_LENGTH + 1)))
ESCAPED = re.compile(rb"\\u00([0-9a-fA-F]{2})|&#x([0-9a-fA-F]{1,2});|&#([0-9]{1,3});")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path):
    with path.open("rb") as inp:
        return json.load(inp)


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as inp:
        for chunk in iter(lambda: inp.read(CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


def fixture_jobs(args):
    release = read_json(args.release)
    inventory = release_inventory(release, args.helper_image)
    jobs = {}
    for profile, command in SUITES.items():
        image = inventory["images"]["craftpulse-ci-" + profile]
        fixture_dir = f"/opt/craftpulse/profiles/{profile}/fixtures"
        jobs["cp181-rules-" + profile] = {
            "stage": "test",
            "tags": ["craftpulse-profiles"],
            "image": {"name": image, "pull_policy": "never"},
            "variables": {"GIT_STRATEGY": "none"},
            "script": [
                "craftpulse-ci version",
                f"craftpulse-ci fixtures {fixture_dir} -- craftpulse-ci {command} --fixture",
            ],
        }
    # JSON is also a GitLab CI YAML mapping. The enclosing fixture sets workflow rules.
    return jobs, True


def scan_stream(stream):
    tail = b""
    found = False
    total = 0
    while chunk := stream.read(CHUNK):
        data = tail + chunk
        found |= marker_in(data)
        tail = data[-SCAN_OVERLAP:]
        total += len(chunk)
    return found, total


def marker_in(data):
    def ascii_escape(match):
        value = int(match[1] or match[2], 16) if not match[3] else int(match[3])
        return bytes([value]) if value < 128 else match[0]

    return FRAGMENTS.search(data) is not None or FRAGMENTS.search(ESCAPED.sub(ascii_escape, data)) is not None


def scan_package(path):
    found = False
    total = 0
    with tarfile.open(path, "r|gz") as archive:
        for entry in archive:
            found |= marker_in(os.fsencode(entry.name))
            if entry.isdir():
                continue
            require(entry.isfile(), "package contains a nonregular entry")
            with archive.extractfile(entry) as stream:
                hit, size = scan_stream(stream)
            found |= hit
            total += size
    return found, total


def scan_sources(args):
    sources = {}
    complete = True
    for kind in MARKER_SOURCES:
        paths = getattr(args, kind)
        hashes, hits = [], 0
        for path in paths:
            require(path.is_file() and not path.is_symlink(), "expected a regular export")
            if kind == "packages":
                hit, size = scan_package(path)
            else:
                open_export = gzip.open if path.suffix == ".gz" else Path.open
                with open_export(path, "rb") as stream:
                    hit, size = scan_stream(stream)
            require(size > 0, "marker scan received an empty export")
            hits += hit or marker_in(os.fsencode(path.name))
            hashes.append(sha256(path))
        sources[kind] = {"sha256": sorted(hashes), "files_with_matches": hits}
        complete &= hits == 0
    return {"expected_matches_per_source": 0, "fragment_length": FRAGMENT_LENGTH, "sources": sources}, complete


def metric_comparison(args):
    metrics = set()
    pairs = []
    for expected, actual in args.pair:
        expected, actual = expected.resolve(), actual.resolve()
        require(not expected.samefile(actual), "provide a separate actual export")
        metrics.update(row["metric_id"].split(".")[0] for row in read_json(expected)["records"])
        result = subprocess.run(
            [str(args.dataset.resolve()), "compare", str(expected), str(actual)], cwd=ROOT,
            capture_output=True, text=True, check=False, timeout=120,
        )
        count = re.search(r"(?m)^differences: (\d+)$", result.stdout)
        pairs.append({"expected_sha256": sha256(expected), "actual_sha256": sha256(actual),
                      "differences": int(count[1]) if count else None, "exit_code": result.returncode})
    missing = sorted(REQUIRED_METRICS - metrics)
    return {"pairs": pairs, "missing_metrics": missing}, not missing and all(
        pair["exit_code"] == 0 and pair["differences"] == 0 for pair in pairs)


def compare_reports(args):
    ci, universal = read_json(args.ci), read_json(args.universal)
    require(re.fullmatch(r"[0-9a-f]{40}", args.sha), "expected full fixture commit SHA")
    require(ci["sha"] == universal["sha"] == args.sha and ci["channel"] == "ci"
            and universal["channel"] == "import", "expected two channels on the same SHA")
    kinds = ("findings", "executions", "coverage")
    same = {}
    for kind in kinds:
        left, right = ci[kind], universal[kind]
        require(isinstance(left, list) and isinstance(right, list) and left and right,
                "comparison requires facts for each kind")
        same[kind] = {"ci_count": len(left), "import_count": len(right),
                      "equal": canonical_rows(left) == canonical_rows(right)}
    return {"fixture_sha": args.sha, "facts": same, "ci_sha256": sha256(args.ci),
            "import_sha256": sha256(args.universal)}, all(row["equal"] for row in same.values())


def canonical_rows(rows):
    require(all(isinstance(row, dict) and row for row in rows), "expected nonempty fact rows")
    return sorted(json.dumps(row, sort_keys=True) for row in rows)


def verify_rejection(args):
    receipt, records = read_json(args.receipt), read_json(args.records)
    require(re.fullmatch(r"[0-9a-f-]{36}", receipt["id"]), "expected receipt ID")
    rows = records["data"]
    journal = not records.get("next_cursor") and any(
        row["outcome"] == "rejected" and row["reason_code"] == args.reason for row in rows)
    with args.trace.open("rb") as stream:
        log = stream.read()
    expected_log = rf"^receipt {receipt['id']}: partial\r?\nrecords: [^\r\n]+\r?\nreason: {args.reason}\r?$"
    log_reason = re.search(expected_log.encode(), log, re.MULTILINE) is not None
    before, after = read_json(args.before), read_json(args.after)
    require(before and after and not args.before.samefile(args.after), "expected snapshots before and after")
    results = {"receipt": (receipt["channel"] == "ci" and receipt["status"] == "partial"
                           and receipt["rejected_count"] > 0 and receipt["reason_code"] == args.reason),
               "journal": journal, "log": log_reason, "previous_result": before == after}
    paths = ("receipt", "records", "trace", "before", "after")
    return {"expected_reason": args.reason, "receipt_id": receipt["id"], "checks": results,
            "sha256": {name: sha256(getattr(args, name)) for name in paths}}, all(results.values())


def scan_runs(path, sha, job, release, profile, kind):
    image_key = "craftpulse-ci-" + profile
    image_digest = release["images"][image_key].rsplit("@", 1)[1]
    require(re.fullmatch(DIGEST, image_digest), "expected a pinned profile image")
    tools = read_json(path)["tools"]
    expected = sorted((CODE_LINTERS[profile], "jscpd", "lizard"))
    require(sorted(tool["producer"] for tool in tools) == expected,
            "scan manifest must contain one run of each code tool")
    for tool in tools:
        require(tool["sha"] == sha and tool["profile_id"] == profile
                and tool["profile_image_digest"] == image_digest
                and tool["rules_hash"] == release["rule_hashes"][profile]
                and tool["report_kind"] == kind and tool["mode"] == "builtin"
                and tool["producer_version"] == release["ci_tool_versions"][tool["producer"]]
                and tool["ci"]["provider"] == "gitlab"
                and tool["ci"]["project_native_id"] == str(job["pipeline"]["project_id"])
                and tool["ci"]["run_native_id"] == str(job["pipeline"]["id"])
                and tool["ci"]["job_native_id"] == str(job["id"]),
                "scan provenance differs from the job, commit or release")
    return [{"tool": tool["producer"], "version": tool["producer_version"],
             "exit": tool["exit_class"], "completeness": tool["completeness"],
             "reports": [report["file"]["sha256"] for report in tool["reports"]]} for tool in tools]


def timing(args):
    release = read_json(args.release)
    require(all(re.fullmatch(r"[0-9a-f]{40}", sha) for sha in (args.sha, release["commit_sha"])),
            "expected full fixture and release SHAs")
    require(19_000 <= args.lines <= 20_000, "fixture size must be close to 20,000 lines")
    require(len(args.normal) == 3, "expected three measured jobs")
    pipeline = read_json(args.pipeline)
    require(pipeline["source"] == "merge_request_event" and pipeline["sha"] == args.sha,
            "expected the MR head pipeline")
    normal, short = [], []
    identities = set()
    for sample in [*args.normal, args.short]:
        job_file, manifest, trace = sample
        job = read_json(job_file)
        duration, queue = job["duration"], job["queued_duration"]
        require(job["pipeline"]["id"] == pipeline["id"] and job["pipeline"]["sha"] == args.sha
                and job["pipeline"]["project_id"] == pipeline["project_id"]
                and job["commit"]["id"] == args.sha and job["runner"]["id"] == args.runner
                and job["id"] not in identities, "expected distinct jobs on the named MR runner and SHA")
        require(all(type(n) in (int, float) and math.isfinite(n) and n >= 0
                    for n in (duration, queue)), "missing GitLab duration or queue measurement")
        identities.add(job["id"])
        tools = scan_runs(manifest, args.sha, job, release, args.profile, "code")
        with trace.open("rb") as stream:
            log = stream.read()
        policies = re.findall(rb"Using effective pull policy of \[([^\]]+)\]", log)
        require(policies and set(policies) == {b"never"}
                and b"Pulling docker image" not in log and b"Downloading vulnerability DB" not in log,
                "job trace does not confirm a prewarmed run")
        target = short if sample is args.short else normal
        target.append({"job_id": job["id"], "duration_seconds": duration, "queue_seconds": queue,
                       "status": job["status"], "tools": tools, "job_sha256": sha256(job_file),
                       "manifest_sha256": sha256(manifest), "trace_sha256": sha256(trace)})
    normal_ok = all(row["status"] == "success" and 0 < row["duration_seconds"] <= 300
                    and all(t["completeness"] == "complete" and t["exit"] in ("success", "findings")
                            and t["reports"] for t in row["tools"]) for row in normal)
    short_ok = short[0]["status"] in {"success", "failed"} and all(
        t["completeness"] == "partial" and t["exit"] == "timeout" and not t["reports"]
        for t in short[0]["tools"])
    return {"release_sha": release["commit_sha"], "pipeline_id": pipeline["id"],
            "fixture_sha": args.sha, "lines": args.lines, "profile": args.profile,
            "runner_id": args.runner, "execution_limit_seconds": 300,
            "normal": normal, "short": short[0]}, normal_ok and short_ok


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    fixtures = commands.add_parser("fixture-jobs")
    fixtures.add_argument("--release", type=Path, required=True)
    fixtures.add_argument("--helper-image", required=True)
    fixtures.set_defaults(run=fixture_jobs)
    scan = commands.add_parser("scan-marker")
    for source in MARKER_SOURCES:
        scan.add_argument("--" + source, type=Path, action="append", required=True)
    scan.set_defaults(run=scan_sources)
    metrics = commands.add_parser("compare-metrics")
    metrics.add_argument("--dataset", type=Path, required=True, help="compiled dataset command")
    metrics.add_argument("--pair", type=Path, nargs=2, action="append", required=True,
                         metavar=("EXPECTED", "ACTUAL"))
    metrics.set_defaults(run=metric_comparison)
    reports = commands.add_parser("compare-reports")
    reports.add_argument("--sha", required=True)
    for name in ("ci", "universal"):
        reports.add_argument("--" + name, type=Path, required=True)
    reports.set_defaults(run=compare_reports)
    rejection = commands.add_parser("verify-rejection")
    rejection.add_argument("--reason", choices=("invalid_report", "unsupported_report_version"), required=True)
    for name in ("receipt", "records", "trace", "before", "after"):
        rejection.add_argument("--" + name, type=Path, required=True)
    rejection.set_defaults(run=verify_rejection)
    measure = commands.add_parser("timing")
    measure.add_argument("--release", type=Path, required=True)
    measure.add_argument("--pipeline", type=Path, required=True)
    measure.add_argument("--runner", type=int, required=True)
    measure.add_argument("--lines", type=int, required=True)
    measure.add_argument("--sha", required=True)
    measure.add_argument("--profile", choices=CODE_LINTERS, required=True)
    measure.add_argument("--normal", type=Path, nargs=3, action="append", required=True,
                         metavar=("JOB", "SCAN_MANIFEST", "TRACE"))
    measure.add_argument("--short", type=Path, nargs=3, required=True,
                         metavar=("JOB", "SCAN_MANIFEST", "TRACE"))
    measure.set_defaults(run=timing)
    args = parser.parse_args()
    try:
        result, ok = args.run(args)
    except (OSError, ValueError, KeyError, IndexError, TypeError, tarfile.TarError,
            EOFError, subprocess.SubprocessError):
        # The inputs include operator exports. Errors can contain unsafe paths or field values.
        parser.exit(1, "Invalid or incomplete acceptance inputs\n")
    if args.command != "fixture-jobs":
        result["outcome"] = "passed" if ok else "failed"
    print(json.dumps(result, sort_keys=True, indent=2, allow_nan=False))
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
