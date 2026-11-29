"""Compare pinned tools with the demo findings after each patch."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DOCS_PROFILE = ROOT / "backend/internal/ci/profiles/git-markdown-openapi"
GITLEAKS = "github.com/zricethezav/gitleaks/v8"


def command(args, *, cwd=ROOT, allowed=(0,), env=None):
    excluded = {"RELEASE_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_TOKEN"}
    safe_env = {k: v for k, v in (env if env is not None else os.environ).items() if k not in excluded}
    result = subprocess.run(args, cwd=cwd, env=safe_env, stdout=subprocess.PIPE, text=True, check=False)
    if result.returncode not in allowed:
        raise subprocess.CalledProcessError(result.returncode, args)
    return result.stdout.strip()


def image_command(image, repo, reports, *args, env=None, docs=False, allowed=(0,)):
    if not image:
        return command(args, cwd=repo, allowed=allowed, env=(dict(os.environ, **env) if env else None))
    docker = ["docker", "run", "--rm", "--platform", "linux/amd64", "--network", "none",
              "--user", f"{os.getuid()}:{os.getgid()}", "--workdir", "/repo",
              "--mount", f"type=bind,source={repo},target=/repo",
              "--mount", f"type=bind,source={reports},target=/reports"]
    if docs:
        docker += ["--env", "HOME=/tmp"]
    for key, value in (env or {}).items():
        docker += ["--env", f"{key}={value}"]
    return command([*docker, image, *args], allowed=allowed)


def go_findings(image, repo, reports):
    path = "/reports" if image else str(reports)

    def lint(file, *linters):
        (reports / file).unlink(missing_ok=True)
        image_command(image, repo, reports, "golangci-lint", "run", "--no-config",
                      "--enable-only", ",".join(linters), "--output.json.path", f"{path}/{file}", allowed=(0, 1))
        out = json.loads((reports / file).read_text())
        if out["Report"].get("Error"):
            raise RuntimeError("golangci-lint could not analyze the demo")
        return out["Issues"] or []

    def issue(row):
        pos = row["Pos"]
        rule = row["FromLinter"]
        if rule == "staticcheck":
            rule += "/" + row["Text"].split(":", 1)[0]
        return ("golangci-lint", rule, pos["Filename"], pos["Line"], "")

    findings = {issue(row) for row in lint("lint.json", "errcheck", "staticcheck")}
    exception = repo / "internal/report/report.go"
    original = exception.read_text()
    if original.count(" //nolint:staticcheck") != 1:
        raise RuntimeError("demo staticcheck exception changed")
    exception.write_text(original.replace(" //nolint:staticcheck", ""))
    try:
        accepted = {issue(row) for row in lint("accepted.json", "staticcheck")} - findings
    finally:
        exception.write_text(original)

    test_log = image_command(image, repo, reports, "go", "test", "-json", "./...", allowed=(0, 1))
    locations = {}
    failed = set()
    package_failures = set()
    module = (repo / "go.mod").read_text().splitlines()[0].split()[1]
    for line in test_log.splitlines():
        event = json.loads(line)
        package = event.get("Package")
        test = event.get("Test")
        if test:
            key = (package, test)
            if event["Action"] == "fail":
                failed.add(key)
            if event["Action"] == "output" and (match := re.match(r"\s*([^:\s]+\.go):(\d+):", event["Output"])):
                directory = package.removeprefix(module).lstrip("/")
                file = (Path(directory) / match[1]).as_posix()
                locations[key] = (file, int(match[2]))
        elif event["Action"] == "fail":
            package_failures.add(package)
    if package_failures != {package for package, _ in failed}:
        raise RuntimeError("demo Go tests failed outside a test case")
    findings.update(("go test", f"{package}.{test}", *locations[(package, test)], "") for package, test in failed)
    return findings, accepted


def secrets_findings(repo, reports, gitleaks):
    report = reports / "secrets.json"
    report.unlink(missing_ok=True)
    command([str(gitleaks), "dir", "--redact=100", "--no-banner", "--report-format", "json",
             "--report-path", str(report), "."], cwd=repo, allowed=(0, 1))
    return {("gitleaks", row["RuleID"], row["File"], row["StartLine"], "") for row in json.loads(report.read_text())}


def markdown_findings(image, repo, reports):
    (reports / "docs.sarif").unlink(missing_ok=True)
    image_path = "/reports" if image else str(reports)
    fixture = {"CRAFTPULSE_REPORT": f"{image_path}/docs.sarif", "CRAFTPULSE_FACTS_REPORT": f"{image_path}/docs.txt"}
    local_config = [] if image else ["--profile-dir", str(DOCS_PROFILE)]
    image_command(image, repo, reports, "craftpulse-ci", "docs", "--fixture", *local_config, env=fixture, docs=True)
    sarif = json.loads((reports / "docs.sarif").read_text())
    links = set()
    for run in sarif["runs"]:
        for finding in run.get("results") or []:
            if finding["ruleId"] not in {"missing-file", "missing-anchor"}:
                continue
            loc = finding["locations"][0]["physicalLocation"]
            message = finding["message"]["text"].removeprefix("link target ")
            separator = ": no heading" if finding["ruleId"] == "missing-anchor" else " does not exist"
            target = message.split(separator, 1)[0]
            links.add(("craftpulse-docs", finding["ruleId"], loc["artifactLocation"]["uri"], loc["region"]["startLine"], target))

    return links


def docs_findings(image, repo, reports):
    links = markdown_findings(image, repo, reports)
    image_path = "/reports" if image else str(reports)
    (reports / "specs.json").unlink(missing_ok=True)
    config = "/opt/craftpulse/profiles/git-markdown-openapi/spectral.yaml" if image else str(DOCS_PROFILE / "spectral.yaml")
    specs = sorted("./" + file.relative_to(repo).as_posix() for file in (repo / "docs").rglob("*.openapi.yaml"))
    image_command(image, repo, reports, "spectral", "lint", "--ruleset", config, "--format", "json",
                  "--output", f"{image_path}/specs.json", "--quiet", *specs, docs=True, allowed=(0, 1))
    scope = set(json.loads((DOCS_PROFILE / "profile.json").read_text())["spec_errors"])
    output = json.loads((reports / "specs.json").read_text())
    return links | {("spectral", row["code"], row["source"].removeprefix("/repo/").removeprefix(f"{repo}/").removeprefix("./"),
                     row["range"]["start"]["line"] + 1,
                     "#" + "".join("/" + str(part).replace("~", "~0").replace("/", "~1") for part in row["path"]))
                    for row in output if row["code"] in scope}


def check_demo_findings(go_image, docs_image, *, code_only=False):
    expected = json.loads((ROOT / "demo-dataset/expected-findings.json").read_text())
    with tempfile.TemporaryDirectory(prefix="craftpulse-demo-findings-") as temp:
        work = Path(temp).resolve()
        repo, generated, reports = work / "repo", work / "dataset", work / "reports"
        reports.mkdir()
        command(["go", "run", "./cmd/dataset", "generate", "--seed", "21",
                 "--out", str(work / "model.json"), "--repo-dir", str(generated)], cwd=ROOT / "demo-dataset")
        command(["git", "clone", "-q", str(generated / "repos" / (expected["repository_id"] + ".git")), str(repo)])
        if command(["git", "rev-parse", "HEAD"], cwd=repo) != expected["base_sha"]:
            raise RuntimeError("demo base commit differs from the expectation")

        gitleaks = work / "gitleaks"
        version = command(["go", "list", "-m", "-f", "{{.Version}}", GITLEAKS], cwd=ROOT / "backend").removeprefix("v")
        command(["go", "build", "-ldflags", f"-X {GITLEAKS}/version.Version={version}", "-o", str(gitleaks), GITLEAKS],
                cwd=ROOT / "backend")
        versions = {
            "go test": image_command(go_image, repo, reports, "go", "env", "GOVERSION"),
            "golangci-lint": image_command(go_image, repo, reports, "golangci-lint", "version", "--short"),
            "gitleaks": command([str(gitleaks), "version"]),
        }
        if not code_only:
            versions.update({"craftpulse-docs": json.loads((DOCS_PROFILE / "profile.json").read_text())["tools"]["craftpulse-docs"],
                             "spectral": image_command(docs_image, repo, reports, "spectral", "--version", docs=True)})
        expected_versions = expected["tools"]
        if code_only:
            expected_versions = {name: expected_versions.get(name) for name in versions}
        if versions != expected_versions:
            raise RuntimeError(f"demo tool versions differ: expected={expected_versions}, actual={versions}")

        applied = []
        for state in expected["states"]:
            if state["patches"][:len(applied)] != applied:
                raise RuntimeError(f"demo patch sequence diverged: {state['id']}")
            for patch in state["patches"][len(applied):]:
                command(["git", "apply", "--index", str(generated / "patches" / (patch + ".patch"))], cwd=repo)
            applied = state["patches"]
            if state.get("tree") and command(["git", "write-tree"], cwd=repo) != state["tree"]:
                raise RuntimeError(f"demo tree differs: {state['id']}")
            findings, accepted = go_findings(go_image, repo, reports)
            findings |= secrets_findings(repo, reports, gitleaks)
            if not code_only:
                findings |= docs_findings(docs_image, repo, reports)
            want, want_accepted = set(), set()
            for row in state["findings"]:
                if row["producer"] not in expected["tools"]:
                    raise RuntimeError(f"demo finding has unknown producer: {row['producer']}")
                if row["producer"] not in versions or row["status"] == "resolved":
                    continue
                identity = (row["producer"], row["rule"], row["file"], row["line"], row.get("target", ""))
                (want_accepted if row["status"] == "accepted" else want).add(identity)
            if findings != want or accepted != want_accepted:
                raise RuntimeError(f"{state['id']}: unexpected={sorted(findings - want)}, missing={sorted(want - findings)}, "
                                   f"unexpected accepted={sorted(accepted - want_accepted)}, missing accepted={sorted(want_accepted - accepted)}")
            print(f"{state['id']}: {len(findings)} findings and {len(accepted)} accepted findings")
