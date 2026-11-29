"""Run the MVP-09 adapter tests or verify evidence collected on the stand."""

import argparse
from collections import Counter
from datetime import datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
APP = "github.com/Avtobot22/craftPulse/backend/internal/app"
SUITES = {
    "sonarqube": (
        "TestContract_SonarQubeAdapter",
        "TestSonarQubeLocalEvidence",
        "TestSonarQubeReports",
        "TestSonarQubePartialWindowAndFailures",
        "TestSonarQubeCheckAccess_BrowseAndRevocation",
        "TestNormalizeSonar_AnalysisReports",
    ),
    "confluencedc": (
        "TestContract_ConfluenceDCAdapter",
        "TestConfluenceDCInventory",
        "TestConfluenceDCFailures",
        "TestConfluenceDCIngestsPageEditAndReplays",
        "TestContract_ConfluenceDCOAuthAccess",
        "TestSourceLinks_LinkReadRevokeAndRelink",
        "TestWikiDocumentationEnvelope",
    ),
    "git": (
        "TestGitAdapter_PassesTheContract",
        "TestGitAdapter_InventoryByHTTPSAndSSH",
        "TestGitAdapter_IncrementReadsOnlyChangedPaths",
        "TestGitAdapter_InterruptedCloneRecovers",
        "TestGitAdapter_LargeRepositoryAnswersPreparingAndRespectsLimits",
        "TestGitAdapter_RepositoryContentDoesNotRun",
        "TestGitAdapter_RefusesUnsafeAddressesBeforeGit",
    ),
    "core": (
        "TestConnections_SyncStatusAndLastSuccess",
        "TestSync_NextPageFailureKeepsTheCursorAndJournal",
        "TestSync_AuthStopsCollection",
        "TestSync_RateLimitHoldsEveryRequest",
        "TestSync_UnavailableSourceIsRepeatedWithBackoff",
        "TestSync_ReconcileFindsMissedAndStaleObjects",
        "TestSync_ReconcileSonarAndGitAfterRecovery",
        "TestSecurityMetrics_FromImportedReports",
    ),
}
PHASES = ("backfill", "change", "replay-1", "replay-2", "replay-3")
HTTP_FAULTS = {
    "http-401": "unauthorized", "http-403": "forbidden", "http-429": "rate_limited",
    "slow-response": "timeout", "broken-next-page": "unavailable",
}
GIT_FAULTS = {"broken-connection": "unavailable", "slow-clone": "timeout"}
EXPORTS = (
    "api-responses.txt",
    "normalized-data.txt",
    "object-members.txt",
    "core-dump.txt",
    "api-logs.jsonl",
    "worker-logs.jsonl",
    "sonarqube-logs.jsonl",
    "git-logs.jsonl",
    "git-process-args.txt",
    "reconciliation-reports.txt",
)


class InvalidEvidence(Exception):
    pass


def go_outcomes(output, tests):
    outcomes = dict.fromkeys(tests, "missing")
    package_outcome = "missing"
    skipped = set()
    for line in output.splitlines():
        event = json.loads(line)
        outcome = event.get("Action")
        if event.get("Package") != APP or outcome not in {"pass", "fail", "skip"}:
            continue
        name = event.get("Test")
        if name is None:
            package_outcome = outcome if package_outcome == "missing" else "duplicate"
        elif name in outcomes:
            outcomes[name] = outcome if outcomes[name] == "missing" else "duplicate"
        elif outcome == "skip":
            skipped.add(name.partition("/")[0])
    for name in skipped & outcomes.keys():
        if outcomes[name] == "pass":
            outcomes[name] = "skip"
    return package_outcome, outcomes


def local(args):
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True, stderr=subprocess.DEVNULL).strip()
    tracked_changes = subprocess.run(
        ["git", "diff", "HEAD", "--quiet", "--", "backend"], cwd=ROOT, check=False,
    ).returncode
    tests = SUITES[args.suite]
    env = os.environ.copy()
    env.setdefault("GOMAXPROCS", "2")
    result = subprocess.run(
        ["timeout", "-k", "2s", "90s", "go", "test", "-p=2", "./internal/app", "-parallel=2",
         "-count=1", "-json", "-run", "^(" + "|".join(tests) + ")$"],
        cwd=ROOT / "backend", env=env, check=False,
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    )
    code = result.returncode
    try:
        package, outcomes = go_outcomes(result.stdout, tests)
    except ValueError:
        package, outcomes = "invalid_output", dict.fromkeys(tests, "unknown")
    return {
        "environment": "local integration fixtures", "suite": args.suite,
        "checkout_sha": revision, "backend_has_tracked_changes": tracked_changes != 0,
        "test_exit_code": code, "package_outcome": package, "scenarios": outcomes,
        "passed": code == 0 and package == "pass" and all(outcome == "pass" for outcome in outcomes.values()),
    }


def read_json(path):
    with path.open(encoding="utf-8") as source:
        return json.load(source)


def index_rows(rows):
    if not isinstance(rows, list) or not rows:
        raise InvalidEvidence("expected a nonempty list of reconciliation rows")
    counts = Counter()
    for row in rows:
        if (not isinstance(row, dict) or row.keys() != {"key", "revision"}
                or not isinstance(row["key"], list) or not row["key"]
                or not isinstance(row["revision"], str) or not row["revision"]
                or any(not isinstance(part, str) or not part for part in row["key"])):
            raise InvalidEvidence("invalid reconciliation row")
        counts[(tuple(row["key"]), row["revision"])] += 1
    duplicate_count = sum(counts.values()) - len({key for key, _ in counts})
    return counts, duplicate_count


def reconcile(args):
    before, before_duplicates = index_rows(read_json(args.before))
    after, after_duplicates = index_rows(read_json(args.after))
    if before_duplicates or after_duplicates or before == after:
        raise InvalidEvidence("reference lists must be unique and show the source change")
    phases = {}
    capture = read_json(args.captures)
    if not isinstance(capture, dict) or set(capture) != set(PHASES):
        raise InvalidEvidence("expected backfill, change and three replay captures")
    for phase in PHASES:
        data = capture[phase]
        if not isinstance(data, dict) or data.keys() != {"rows", "pages"}:
            raise InvalidEvidence("each capture must specify rows and number of completed pages")
        pages = data["pages"]
        if type(pages) is not int or pages < (2 if phase == "backfill" else 1):
            raise InvalidEvidence("capture has insufficient completed pages")
        actual, duplicates = index_rows(data["rows"])
        expected = before if phase == "backfill" else after
        missing = len(expected.keys() - actual.keys())
        extra = len(actual.keys() - expected.keys())
        phases[phase] = {
            "pages": pages, "expected": len(expected), "actual": sum(actual.values()),
            "missing": missing, "extra": extra, "duplicates": duplicates,
            "passed": missing == extra == duplicates == 0,
        }
    return {
        "environment": "stand evidence", "adapter": args.adapter,
        "release_sha": args.release_sha, "source_version": args.source_version,
        "phases": phases, "passed": all(phase["passed"] for phase in phases.values()),
    }


def timestamp(value):
    if not isinstance(value, str):
        raise InvalidEvidence("missing timestamp in sync status")
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if result.utcoffset() is None:
        raise InvalidEvidence("sync status timestamp requires a timezone")
    return result


def data_kinds(status):
    rows = status["data_kinds"]
    result = {row["data_kind"]: row for row in rows}
    if len(result) != len(rows):
        raise InvalidEvidence("duplicate data kind in sync status")
    return result


def fault_outcome(data, kind, error):
    before, failed, recovered = (data[phase] for phase in ("before", "failed", "recovered"))
    connection = before["connection_id"]
    initial, failure, recovery = map(data_kinds, (before, failed, recovered))
    if (not connection or any(s["connection_id"] != connection for s in (failed, recovered))
            or initial.keys() != failure.keys() or initial.keys() != recovery.keys() or kind not in initial):
        raise InvalidEvidence("sync snapshots must describe the same connection and data kinds")
    start = initial[kind]
    fault = failure[kind]
    end = recovery[kind]
    last_success = timestamp(start["last_success_at"])
    failed_at = timestamp(fault["last_attempt_at"])
    last_reconcile = recovered["last_reconcile"]
    checks = {
        "baseline_successful": start["last_outcome"] == "success",
        "failure_visible": (fault["last_outcome"] == "error" and fault["last_error_code"] == error
                            and failed_at > timestamp(start["last_attempt_at"])),
        "last_success_preserved": all(failure[name]["last_success_at"] == row["last_success_at"]
                                      for name, row in initial.items()),
        "watermark_preserved": fault["watermark"] == start["watermark"],
        "recovery_successful": (end["last_outcome"] == "success" and end["last_error_code"] is None
                                and timestamp(end["last_attempt_at"]) > failed_at
                                and timestamp(end["last_success_at"]) > max(last_success, failed_at)),
        "recovery_reconciled": (
            last_reconcile is not None and last_reconcile["outcome"] == "complete"
            and timestamp(last_reconcile["finished_at"]) >= timestamp(last_reconcile["started_at"]) > failed_at
            and all(type(last_reconcile[name]) is int
                    for name in ("expected_count", "observed_count", "missing_count", "changed_count"))
            and last_reconcile["expected_count"] > 0
            and last_reconcile["expected_count"] == last_reconcile["observed_count"]
            and last_reconcile["missing_count"] == last_reconcile["changed_count"] == 0
        ),
    }
    return {"expected_error": error, "checks": checks, "passed": all(checks.values())}


def faults(args):
    expected = GIT_FAULTS if args.adapter == "git" else HTTP_FAULTS
    captures = read_json(args.captures)
    if not isinstance(captures, dict) or captures.keys() != expected.keys():
        raise InvalidEvidence("expected all fault captures for the selected adapter")
    kind = "reports" if args.adapter == "sonarqube" else "documents"
    results = {name: fault_outcome(captures[name], kind, error) for name, error in expected.items()}
    return {
        "environment": "stand evidence", "adapter": args.adapter,
        "release_sha": args.release_sha, "source_version": args.source_version,
        "faults": results, "passed": all(result["passed"] for result in results.values()),
    }


def protected_variants(values):
    if not isinstance(values, list) or not values or any(not isinstance(value, str) or not value for value in values):
        raise InvalidEvidence("protected values must be a nonempty JSON list of strings")
    return {variant.encode("utf-8") for value in values
            for variant in (value, json.dumps(value, ensure_ascii=False)[1:-1], json.dumps(value)[1:-1])}


def marker_checks(manifest):
    marker = manifest["secret_marker"]
    parts = marker["parts"]
    if not isinstance(parts, list) or not parts:
        raise InvalidEvidence("marker manifest must contain fragment fingerprints")
    checks = {}
    for part in parts:
        length, offset = part["length"], part["offset"]
        if type(length) is not int or type(offset) is not int or length < 1 or offset < 0:
            raise InvalidEvidence("invalid marker fragment bounds")
        checks.setdefault((part["pattern"], length), set()).add(part["sha256"])
    full_length = max(part["offset"] + part["length"] for part in parts)
    checks.setdefault((marker["pattern"], full_length), set()).add(marker["value_sha256"])
    if any(not re.fullmatch(r"[0-9a-f]{64}", digest) for digests in checks.values() for digest in digests):
        raise InvalidEvidence("invalid marker fingerprint")
    try:
        return [(re.compile(("(?=(" + pattern + "))").encode("ascii")), length, digests)
                for (pattern, length), digests in checks.items()]
    except (UnicodeError, re.error):
        raise InvalidEvidence("invalid marker pattern") from None


def matches_marker(data, markers):
    return any(len(match[1]) == length and sha256(match[1]).hexdigest() in digests
               for pattern, length, digests in markers for match in pattern.finditer(data))


def scan_file(path, variants, markers=(), block_size=1 << 20):
    overlap = max(max(map(len, variants)), max((length for _, length, _ in markers), default=0)) - 1
    tail = b""
    size = 0
    found = False
    try:
        with path.open("rb") as source:
            while block := source.read(block_size):
                size += len(block)
                combined = tail + block
                found = found or any(variant in combined for variant in variants) or matches_marker(combined, markers)
                tail = combined[-overlap:] if overlap else b""
    except OSError:
        return {"bytes": size, "outcome": "unreadable"}
    if found:
        outcome = "protected_value_present"
    elif size == 0:
        outcome = "empty"
    else:
        outcome = "clean"
    return {"bytes": size, "outcome": outcome}


def scan(args):
    variants = protected_variants(read_json(args.protected_values))
    names, markers = EXPORTS, ()
    if args.marker_manifest is not None:
        markers = marker_checks(read_json(args.marker_manifest))
        names = (*names, "confluencedc-logs.jsonl")
    artifacts = {name: scan_file(args.exports / name, variants, markers) for name in names}
    return {
        "environment": "stand evidence", "wiki_marker_checked": bool(markers), "artifacts": artifacts,
        "passed": all(artifact["outcome"] == "clean" for artifact in artifacts.values()),
    }


def source_version(value):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 .+_:/()-]{0,79}", value):
        raise argparse.ArgumentTypeError("expected a source version label")
    return value


def release_sha(value):
    if not re.fullmatch(r"[0-9a-f]{40}", value):
        raise argparse.ArgumentTypeError("expected the 40-character release SHA")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    local_parser = commands.add_parser("local")
    local_parser.add_argument("suite", choices=SUITES)
    for name, inputs in (("reconcile", ("before", "after", "captures")), ("faults", ("captures",))):
        compare_parser = commands.add_parser(name)
        compare_parser.add_argument("adapter", choices=("sonarqube", "confluencedc", "git"))
        compare_parser.add_argument("--release-sha", type=release_sha, required=True)
        compare_parser.add_argument("--source-version", type=source_version, required=True)
        compare_parser.add_argument("--report", type=Path, required=True)
        for name in inputs:
            compare_parser.add_argument(f"--{name}", type=Path, required=True)
    scan_parser = commands.add_parser("scan")
    scan_parser.add_argument("--protected-values", type=Path, required=True)
    scan_parser.add_argument("--marker-manifest", type=Path, help="include Confluence DC exports and marker fingerprints")
    scan_parser.add_argument("--exports", type=Path, required=True)
    for command in (local_parser, scan_parser):
        command.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    try:
        fd = os.open(args.report, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except OSError:
        parser.exit(1, "cannot create the new report\n")

    with os.fdopen(fd, "w", encoding="utf-8") as output:
        try:
            report = {"local": local, "reconcile": reconcile, "faults": faults, "scan": scan}[args.command](args)
        except InvalidEvidence as error:
            report = {"passed": False, "problem": str(error)}
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
            report = {"passed": False, "problem": "could not run the check or read its inputs"}
        json.dump(report, output, indent=2)
        output.write("\n")
    if not report["passed"]:
        sys.stderr.write("check failed, see the report\n")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
