#!/usr/bin/env python3
"""Build, scan and publish the images of one checked main commit."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import tarfile
import urllib.error
import urllib.parse
import urllib.request

from check_demo_findings import check_demo_findings


ROOT = Path(__file__).resolve().parents[1]
REPOSITORY = "Avtobot22/craftPulse"
SHA = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
MANIFEST_TYPE = "application/vnd.craftpulse.release.v1+json"


class ReleaseError(Exception):
    pass


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def run(args, *, cwd=ROOT, capture=False, input_text=None, extra_env=None):
    excluded = {"RELEASE_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_TOKEN"}
    env = {k: v for k, v in os.environ.items() if k not in excluded}
    env.update(extra_env or {})
    result = subprocess.run(args, cwd=cwd, env=env, text=True, input=input_text,
                            stdout=subprocess.PIPE if capture else None, check=True)
    return result.stdout.strip() if capture else None


PROFILES = "backend/internal/ci/profiles"
SECRET_PROFILES = "backend/pkg/secrets/profiles"
SAST_PROFILE = PROFILES + "/opengrep-default"
TRIVY_PROFILE = PROFILES + "/trivy-default"
DOCS_PROFILE = PROFILES + "/git-markdown-openapi"
# Code profiles and the linter configuration each one hashes with profile.json and jscpd.json.
CODE_PROFILES = {"go-default": "golangci.yml", "python-default": "ruff.toml", "js-default": "eslint.config.mjs"}
# Each profile image is exercised by its check script without a network.
PROFILE_CHECKS = {"gitleaks-default": ["scripts/check_secrets_profile.py"], "opengrep-default": ["scripts/check_sast_profile.py"],
                  "trivy-default": ["scripts/check_trivy_profile.py"], "git-markdown-openapi": ["scripts/check_docs_profile.py"],
                  **{name: ["scripts/check_code_profile.py", "--profile", name] for name in CODE_PROFILES}}


def plan(root=ROOT):
    images = [
        {"name": "craftpulse-server", "context": "backend", "dockerfile": "backend/Dockerfile"},
        {"name": "craftpulse-frontend", "context": "frontend", "dockerfile": "frontend/Dockerfile"},
        {"name": "craftpulse-ci", "context": "backend", "dockerfile": "backend/ci.Dockerfile"},
    ]
    profiles = sorted(path.parent.name for directory in (PROFILES, SECRET_PROFILES)
                      for path in (root / directory).glob("*/profile.json"))
    if len(set(profiles)) != len(profiles):
        raise ReleaseError("duplicate CI profile")
    for name in profiles:
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name):
            raise ReleaseError(f"invalid CI profile name: {name}")
        images.append({"name": f"craftpulse-ci-{name}", "context": "backend",
                       "dockerfile": "backend/ci.Dockerfile", "target": name})
    for directory in sorted((root / "backend/cmd").glob("adapter-*")):
        # The recorded-answer server and the retired Data Center binary are not published.
        if directory.name in {"adapter-test", "adapter-confluencedc"}:
            continue
        if not directory.is_dir() or not (directory / "main.go").is_file():
            raise ReleaseError(f"invalid adapter command: {directory.name}")
        if not re.fullmatch(r"adapter-[a-z0-9]+(?:-[a-z0-9]+)*", directory.name):
            raise ReleaseError("invalid adapter directory name")
        images.append({"name": f"craftpulse-{directory.name}", "context": "backend",
                       "dockerfile": "backend/adapter.Dockerfile", "adapter": directory.name})
    for image in images:
        if not (root / image["dockerfile"]).is_file():
            raise ReleaseError(f"missing Dockerfile: {image['dockerfile']}")
    return images


def schema_version(root, name):
    versions = [int(path.name.split("_", 1)[0]) for path in (root / f"backend/migrations/{name}").glob("[0-9]*_*.sql")]
    if not versions:
        raise ReleaseError(f"no {name} migrations")
    return max(versions)


def metadata(root, images):
    adapters = [i["name"] for i in images if i.get("adapter")]
    contract = re.search(r'const CurrentContractVersion = "([^"]+)"',
                         (root / "backend/pkg/adaptersdk/errors.go").read_text())
    if adapters and not contract:
        raise ReleaseError("adapter contract version not found")
    ci_versions, rule_hashes = {}, {}
    if any(image.get("target") == "gitleaks-default" for image in images):
        directory = root / "backend/pkg/secrets/profiles/gitleaks-default"
        policy = read_json(directory / "profile.json")
        version = policy["gitleaks_version"]
        if not re.search(r"github.com/zricethezav/gitleaks/v8 v" + re.escape(version) + r"\s", (root / "backend/go.mod").read_text()):
            raise ReleaseError("Gitleaks profile and Go dependency versions disagree")
        ci_versions["gitleaks"] = version
        rule_hashes["gitleaks-default"] = hashlib.sha256(version.encode() + b"\n" +
            (directory / "rules.toml").read_bytes() + (directory / "profile.json").read_bytes()).hexdigest()
    for name in CODE_PROFILES:
        if not any(image.get("target") == name for image in images):
            continue
        tools, rule_hash = code_profile(root, name)
        for tool, version in tools.items():
            if ci_versions.setdefault(tool, version) != version:
                raise ReleaseError(f"code profiles pin {tool} at different versions")
        rule_hashes[name] = rule_hash
    rule_sources = {}
    if any(image.get("target") == "opengrep-default" for image in images):
        version, rule_hash, sources = sast_profile(root)
        ci_versions["opengrep"] = version
        rule_hashes["opengrep-default"] = rule_hash
        rule_sources["opengrep-default"] = sources
    if any(image.get("target") == "trivy-default" for image in images):
        version, database, rule_hash = trivy_profile(root)
        ci_versions["trivy"], ci_versions["trivy-db"] = version, database
        rule_hashes["trivy-default"] = rule_hash
    if any(image.get("target") == "git-markdown-openapi" for image in images):
        tools, rule_hash = docs_profile(root)
        ci_versions.update(tools)
        rule_hashes["git-markdown-openapi"] = rule_hash
    return {"core_schema_version": schema_version(root, "core"),
            "adapter_schema_versions": {name: schema_version(root, "adapter") for name in adapters},
            "adapter_contract_version": contract[1] if adapters else None,
            "ci_tool_versions": ci_versions, "rule_hashes": rule_hashes, "rule_sources": rule_sources}


def code_profile(root, name):
    """Tool versions of a code profile, checked against the image recipe, and its rules hash.

    golangci-lint and jscpd are pinned in the Dockerfile, Python packages by hash in the requirements of the
    profile, npm packages in its package-lock.json."""
    directory = root / PROFILES / name
    tools = read_json(directory / "profile.json")["tools"]
    dockerfile = (root / "backend/ci.Dockerfile").read_text()
    pinned = {
        "golangci-lint": set(re.findall(r"^ARG GOLANGCI_LINT_VERSION=(\S+)$", dockerfile, re.M)),
        "jscpd": set(re.findall(r"/jscpd-linux-(?:x64|arm64)-musl-([0-9][^/]*)\.tgz", dockerfile)),
    }
    for requirements in sorted(directory.glob("*requirements.txt")):
        for package, version in re.findall(r"^([a-z0-9-]+)==(\S+) ", requirements.read_text(), re.M):
            pinned.setdefault(package, set()).add(version)
    lock = directory / "package-lock.json"
    if lock.is_file():
        for path, package in read_json(lock)["packages"].items():
            if path.count("node_modules/") == 1 and path.startswith("node_modules/"):
                pinned.setdefault(path.removeprefix("node_modules/"), set()).add(package["version"])
    if any(pinned.get(tool) != {version} for tool, version in tools.items()):
        raise ReleaseError(f"{name} profile and image tool versions disagree")
    content = b"".join((directory / file).read_bytes() for file in ["profile.json", CODE_PROFILES[name], "jscpd.json"])
    return {tool: tools[tool] for tool in sorted(tools)}, hashlib.sha256(content).hexdigest()


def sast_profile(root):
    """Opengrep version of the SAST profile, checked against the image recipe, its rules hash and rule sources."""
    directory = root / SAST_PROFILE
    profile = (directory / "profile.json").read_bytes()
    version = json.loads(profile)["tools"]["opengrep"]
    pinned = set(re.findall(r"/opengrep/releases/download/v([0-9][^/]*)/opengrep_", (root / "backend/ci.Dockerfile").read_text()))
    if pinned != {version}:
        raise ReleaseError("SAST profile and image Opengrep versions disagree")
    sources = (directory / "sources.json").read_bytes()
    content = profile + sources + b"".join(path.read_bytes() for path in sorted((directory / "rules").glob("*.yaml")))
    return version, hashlib.sha256(content).hexdigest(), json.loads(sources)["rules"]


def trivy_profile(root):
    """Trivy version of the SCA and IaC profile, checked against the image recipe, the pinned database and the
    rules hash of profile.json, trivy.yaml and trivyignore."""
    directory = root / TRIVY_PROFILE
    profile = (directory / "profile.json").read_bytes()
    version = json.loads(profile)["tools"]["trivy"]
    dockerfile = (root / "backend/ci.Dockerfile").read_text()
    pinned = set(re.findall(r"/trivy/releases/download/v([0-9][^/]*)/trivy_", dockerfile))
    if pinned != {version}:
        raise ReleaseError("Trivy profile and image Trivy versions disagree")
    database = re.findall(r"^ARG TRIVY_DB_REPOSITORY=(\S+@sha256:[0-9a-f]{64})$", dockerfile, re.M)
    if len(database) != 1:
        raise ReleaseError("Trivy database is not pinned by digest")
    content = profile + (directory / "trivy.yaml").read_bytes() + (directory / "trivyignore").read_bytes()
    return version, database[0], hashlib.sha256(content).hexdigest()


def docs_profile(root):
    """Spectral and goldmark versions of the Git documentation profile, checked against its lockfile and
    backend/go.mod, and the rules hash of profile.json and spectral.yaml."""
    directory = root / DOCS_PROFILE
    profile = (directory / "profile.json").read_bytes()
    tools = json.loads(profile)["tools"]
    lock = read_json(directory / "package-lock.json")["packages"].get("node_modules/@stoplight/spectral-cli", {})
    goldmark = re.findall(r"^\s*github.com/yuin/goldmark v(\S+)$", (root / "backend/go.mod").read_text(), re.M)
    if lock.get("version") != tools.get("spectral") or goldmark != [tools.get("goldmark")]:
        raise ReleaseError("docs profile and image tool versions disagree")
    content = profile + (directory / "spectral.yaml").read_bytes()
    return {"spectral": tools["spectral"], "goldmark": tools["goldmark"]}, hashlib.sha256(content).hexdigest()


# Catalog fields and the executables or entry points whose bytes identify each installed tool.
CATALOG = {
    "go-default": (["code"], ["go"], "code"),
    "python-default": (["code"], ["python"], "code"),
    "js-default": (["code"], ["javascript", "typescript"], "code"),
    "opengrep-default": (["sast"], ["go", "python", "javascript", "typescript"], "sast"),
    "trivy-default": (["sca", "iac"], [], "trivy"),
    "gitleaks-default": (["secrets"], [], "secrets"),
    "git-markdown-openapi": (["docs", "openapi"], [], "docs"),
}
NPM_TOOLS = {
    "eslint": ("eslint", "bin/eslint.js"),
    "typescript-eslint": ("typescript-eslint", "dist/index.js"),
    "typescript": ("typescript", "lib/typescript.js"),
    "spectral": ("@stoplight/spectral-cli", "dist/index.js"),
}


def manifest_schemas(root):
    schemas = read_json(root / "backend/pkg/envelope/schemas.gen.json")
    return {name: next(p["schema"]["enum"] for p in schemas[name]["properties"] if p["name"] == "schema_version")
            for name in ("scan_manifest", "execution_manifest")}


def profile_versions(image, root, manifest):
    target = image.get("target")
    if not target:
        return {"craftpulse-ci": manifest["commit_sha"]}
    directory = root / (SECRET_PROFILES if target == "gitleaks-default" else PROFILES) / target
    profile = read_json(directory / "profile.json")
    if profile["profile_id"] != target:
        raise ReleaseError(f"profile ID does not match directory: {target}")
    versions = {"craftpulse-ci": manifest["commit_sha"], **profile.get("tools", {})}
    if target == "gitleaks-default":
        versions["gitleaks"] = profile["gitleaks_version"]
    recipe = (root / "backend/ci.Dockerfile").read_text()
    runtime = {"go-default": ("go", "golang"), "js-default": ("node", "node"),
               "git-markdown-openapi": ("node", "node")}.get(target)
    if runtime:
        tool, base = runtime
        pinned = set(re.findall(rf"^FROM (?:--platform=\S+ )?{base}:([0-9.]+)-alpine@sha256:[0-9a-f]{{64}} ", recipe, re.M))
        if len(pinned) != 1:
            raise ReleaseError(f"no single pinned {base} version for {target}")
        versions[tool] = pinned.pop()
    if len(versions) == 1 or any(not v for v in versions.values()):
        raise ReleaseError(f"missing tool versions for {target}")
    manifest["config_hashes"][target] = {
        str(path.relative_to(directory)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(directory.rglob("*")) if path.is_file() and "fixtures" not in path.relative_to(directory).parts
    }
    return versions


def image_run(reference, *args):
    return run(["docker", "run", "--rm", "--platform", "linux/amd64", "--network", "none",
                reference, *args], capture=True)


def installed_tools(reference, target, versions):
    for name, command, prefix in (("go", ("go", "env", "GOVERSION"), "go"),
                                  ("node", ("node", "--version"), "v"),
                                  ("craftpulse-ci", ("craftpulse-ci", "version"), "craftpulse-ci ")):
        if name in versions and image_run(reference, *command) != prefix + versions[name]:
            raise ReleaseError(f"unexpected {name} version in {reference}")
    paths = []
    for name in versions:
        if name in {"craftpulse-ci", "craftpulse-docs", "goldmark", "gitleaks"}:
            path = "/usr/local/bin/craftpulse-ci"
        elif name == "go":
            path = "/usr/local/go/bin/go"
        elif name in NPM_TOOLS:
            package, entry = NPM_TOOLS[name]
            path = f"/opt/craftpulse/profiles/{target}/node_modules/{package}/{entry}"
        elif name == "lizard":
            path = image_run(reference, "python", "-c", "import lizard; print(lizard.__file__)")
        else:
            path = f"/usr/local/bin/{name}"
        paths.append(path)
    sums = image_run(reference, "sha256sum", *paths).splitlines()
    if len(sums) != len(paths) or any(not re.match(r"^[0-9a-f]{64}\s", line) for line in sums):
        raise ReleaseError(f"missing tool checksums: {reference}")
    return {name: {"version": version, "digest": "sha256:" + line.split()[0], "path": path}
            for (name, version), path, line in zip(versions.items(), paths, sums)}


def trivy_database(reference, pinned):
    cache = "/opt/craftpulse/trivy/db"
    snapshot = json.loads(image_run(reference, "cat", f"{cache}/craftpulse.json"))
    metadata = json.loads(image_run(reference, "cat", f"{cache}/metadata.json"))
    updated_at = datetime.fromisoformat(metadata["UpdatedAt"].replace("Z", "+00:00"))
    snapshot_time = datetime.fromisoformat(snapshot["updated_at"].replace("Z", "+00:00"))
    database_hash = image_run(reference, "sha256sum", f"{cache}/trivy.db").partition(" ")[0]
    if (snapshot["repository"] != pinned or snapshot_time != updated_at or updated_at.tzinfo is None
            or type(metadata["Version"]) is not int or metadata["Version"] <= 0
            or not re.fullmatch(r"[0-9a-f]{64}", database_hash) or database_hash != snapshot["sha256"]):
        raise ReleaseError("Trivy image database metadata differs from the pinned snapshot")
    return {"version": f"{metadata['Version']}@sha256:{snapshot['sha256']}",
            "published_at": metadata["UpdatedAt"], "oci_reference": pinned}


def rule_sources(root, manifest, target, versions):
    def local(file):
        return {"file": file, "source": "craftPulse", "source_version": manifest["commit_sha"],
                "license": "LicenseRef-craftPulse"}
    if target in CODE_PROFILES:
        return [local("profile.json"), local(CODE_PROFILES[target]), local("jscpd.json")]
    if target == "gitleaks-default":
        return [local("rules.toml"), {"file": "config/gitleaks.toml", "source": "https://github.com/gitleaks/gitleaks",
                                     "source_version": versions["gitleaks"], "license": "MIT"}]
    if target == "git-markdown-openapi":
        rules = read_json(root / DOCS_PROFILE / "package-lock.json")["packages"]["node_modules/@stoplight/spectral-rulesets"]
        return [local("spectral.yaml"), {"file": "spectral:oas", "source": "https://github.com/stoplightio/spectral",
                                         "source_version": rules["version"], "license": rules["license"],
                                         "integrity": rules["integrity"]}]
    if target == "trivy-default":
        return [local("trivy.yaml"), local("trivyignore"),
                {"file": "embedded checks", "source": "https://github.com/aquasecurity/trivy",
                 "source_version": versions["trivy"], "license": "Apache-2.0"}]
    return manifest["rule_sources"][target]


def release_profile_metadata(root, images, references, manifest):
    backend = json.loads(run(["go", "run", "./cmd/release-metadata"], cwd=root / "backend", capture=True))
    versions = backend["parser_versions"]
    if not versions or not all(versions.values()):
        raise ReleaseError("normalize parser registry is empty or incomplete")
    manifest.update(parser_versions=versions, manifest_schema_versions=manifest_schemas(root),
                    ci_tools={}, config_hashes={}, ci_profiles={})
    for image in images:
        if not is_ci_image(image):
            continue
        name = image["name"]
        reference = references[name]
        target = image.get("target")
        versions = profile_versions(image, root, manifest)
        manifest["ci_tools"][name] = installed_tools(reference, target, versions)
        if not target:
            continue
        kinds, languages, command = CATALOG[target]
        if target == "gitleaks-default":
            default_rules = backend["gitleaks_default_rules_sha"]
            if not DIGEST.fullmatch("sha256:" + default_rules):
                raise ReleaseError("invalid checksum for embedded Gitleaks rules")
            manifest["config_hashes"][target]["config/gitleaks.toml"] = default_rules
        sources = rule_sources(root, manifest, target, versions)
        if not sources or not all(all(source.get(k) for k in ("file", "source", "source_version", "license")) for source in sources):
            raise ReleaseError(f"missing rule provenance for {target}")
        manifest["rule_sources"][target] = sources
        if target == "trivy-default":
            manifest["trivy_database"] = trivy_database(reference, manifest["ci_tool_versions"]["trivy-db"])
        manifest["ci_profiles"][target] = {
            "mode": "builtin", "analysis_kinds": kinds, "languages": languages,
            "tool_versions": {tool: version for tool, version in versions.items() if tool != "craftpulse-ci"},
            "rules_hash": manifest["rule_hashes"][target],
            "script": [f"craftpulse-ci {command}"],
        }


def release_catalog(manifest):
    def image_fields(name):
        image, _, digest = manifest["images"][name].partition("@")
        if not image or not DIGEST.fullmatch(digest):
            raise ReleaseError(f"invalid catalog image: {name}")
        return {"image": image, "digest": digest}

    profiles = [{"id": target, **profile, **image_fields(f"craftpulse-ci-{target}")}
                for target, profile in sorted(manifest["ci_profiles"].items())]
    profiles += [
        {"id": "wiki-inventory", "mode": "import"},
        {"id": "sarif-import", "mode": "import", "any_language": True,
         "analysis_kinds": ["code", "sast"], "report_format": "sarif"},
        {"id": "sca-import", "mode": "import",
         "analysis_kinds": ["sca"], "report_format": "sarif"},
        {"id": "sonar-import", "mode": "import", "any_language": True, "analysis_kinds": ["code"]},
    ]
    return {"version": 1, "step": image_fields("craftpulse-ci"), "profiles": profiles}


def install_tools(destination, root=ROOT):
    destination.mkdir(parents=True, exist_ok=True)
    for name, tool in read_json(root / ".github/release-tools.json").items():
        with urllib.request.urlopen(tool["url"], timeout=120) as response:
            content = response.read()
        if hashlib.sha256(content).hexdigest() != tool["sha256"]:
            raise ReleaseError(f"checksum mismatch for {name}")
        with tarfile.open(fileobj=io.BytesIO(content), mode="r:gz") as archive:
            member = archive.getmember(name)
            if not member.isfile():
                raise ReleaseError(f"not a regular binary: {name}")
            with archive.extractfile(member) as source, (destination / name).open("wb") as target:
                shutil.copyfileobj(source, target)
        (destination / name).chmod(0o755)


class Registry:
    def __init__(self, actor, password):
        self.authorization = "Basic " + base64.b64encode(f"{actor}:{password}".encode()).decode()

    def resolve(self, name, tag):
        scope = urllib.parse.urlencode({"service": "ghcr.io", "scope": f"repository:avtobot22/{name}:pull,push"})
        request = urllib.request.Request(f"https://ghcr.io/token?{scope}", headers={"Authorization": self.authorization})
        with urllib.request.urlopen(request, timeout=60) as response:
            token = json.load(response)["token"]
        request = urllib.request.Request(f"https://ghcr.io/v2/avtobot22/{name}/manifests/{tag}", method="HEAD", headers={
            "Authorization": f"Bearer {token}",
            "Accept": ", ".join(["application/vnd.oci.image.manifest.v1+json", "application/vnd.oci.image.index.v1+json",
                                  "application/vnd.docker.distribution.manifest.v2+json", "application/vnd.docker.distribution.manifest.list.v2+json"]),
        })
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                digest = response.headers.get("Docker-Content-Digest", "")
        except urllib.error.HTTPError as error:
            error.close()
            if error.code == 404:
                return None
            raise
        if not DIGEST.fullmatch(digest):
            raise ReleaseError("invalid registry digest")
        return digest


def build_cache(image):
    if os.environ.get("CRAFTPULSE_BUILDKIT_CACHE") != "gha":
        return [], []
    scope = f"craftpulse-amd64-{image['name']}"
    restore = [f"type=gha,scope={scope},timeout=30s"]
    save = []
    if os.environ.get("CRAFTPULSE_BUILDKIT_CACHE_WRITE") == "1":
        save.append(f"type=gha,scope={scope},mode=max,timeout=2m,ignore-error=true")
    return restore, save


def build(image, sha, ref, root=ROOT):
    args = ["docker", "build", "--platform", "linux/amd64", "--build-arg", f"COMMIT_SHA={sha}",
            "--label", f"org.opencontainers.image.revision={sha}", "--tag", ref,
            "--file", str(root / image["dockerfile"])]
    restore, save = build_cache(image)
    if restore:
        builder = ["docker", "buildx", "build", "--load", "--cache-from", restore[0]]
        if save:
            builder += ["--cache-to", save[0]]
        args = builder + args[2:]
    if image.get("target"):
        args += ["--target", image["target"]]
    if image.get("adapter"):
        args += ["--build-arg", f"ADAPTER={image['adapter']}"]
    run(args + [str(root / image["context"])], cwd=root)


def build_profile_images(images, sha, root):
    targets = {}
    for image in images:
        name = image["name"]
        context = image["context"]
        target = {
            "context": context,
            "dockerfile": str(Path(image["dockerfile"]).relative_to(context)),
            "platforms": ["linux/amd64"],
            "tags": [f"{name}:check"],
            "args": {"COMMIT_SHA": sha},
            "labels": {"org.opencontainers.image.revision": sha},
        }
        if image.get("target"):
            target["target"] = image["target"]
        restore, save = build_cache(image)
        if restore:
            target["cache-from"] = restore
        if save:
            target["cache-to"] = save
        targets[name] = target
    definition = {"group": {"default": {"targets": list(targets)}}, "target": targets}
    run(["docker", "buildx", "bake", "--file", "-", "--load", "--progress", "plain"],
        cwd=root, input_text=json.dumps(definition))


def check_profile_image(image, root, reference=None):
    name = image["name"]
    reference = reference or f"{name}:check"
    started = time.monotonic()
    print(f"Checking {name}", flush=True)
    smoke_ci(reference)
    if target := image.get("target"):
        if target not in PROFILE_CHECKS:
            raise ReleaseError(f"no rule fixture check for {target}")
        script, *options = PROFILE_CHECKS[target]
        run([sys.executable, str(root / script), *options, "--image", reference], cwd=root)
    print(f"Checked {name} in {time.monotonic() - started:.1f}s", flush=True)


def is_ci_image(image):
    return image["dockerfile"] == "backend/ci.Dockerfile"


def check_ci_images(sha, root=ROOT):
    images = [image for image in plan(root)
              if is_ci_image(image)]
    build_profile_images(images, sha, root)
    # Each smoke check uses its own temporary workspace and containers.
    with ThreadPoolExecutor(max_workers=2) as workers:
        for _ in workers.map(lambda image: check_profile_image(image, root), images):
            pass
    check_demo({image["name"]: f"{image['name']}:check" for image in images})


def check_demo(references):
    required = ("craftpulse-ci-go-default", "craftpulse-ci-git-markdown-openapi")
    missing = [name for name in required if not references.get(name)]
    if missing:
        raise ReleaseError("missing images for demo findings check: " + ", ".join(missing))
    check_demo_findings(*(references[name] for name in required))


def smoke_adapter(ref):
    run(["docker", "run", "--rm", "--platform", "linux/amd64", "--network", "none", "--entrypoint", "/bin/sh", ref, "-ec",
         'test "$(id -u)" = 65532; test "$(id -g)" = 65532; test "$(id -un)" = nonroot; '
         'test "$GIT_CACHE_DIR" = /var/cache/craftpulse-git; '
         'mkdir -p "$GIT_CACHE_DIR/clones" "$GIT_CACHE_DIR/work"; '
         'ssh -G -F /dev/null git@example.invalid >/dev/null'])


def smoke_ci(ref):
    run(["docker", "run", "--rm", "--platform", "linux/amd64", "--network", "none", ref, "sh", "-ec",
         'test "$(id -u)" = 65532; test "$(id -g)" = 65532; craftpulse-ci version'])


def validate_original(manifest, sha, images, resolved, expected_metadata):
    if manifest.get("schema_version") != 1 or manifest.get("commit_sha") != sha:
        raise ReleaseError("stored release belongs to another commit or schema")
    if any(not digest or not DIGEST.fullmatch(digest) for digest in resolved.values()) or manifest.get("images") != {i["name"]: f"ghcr.io/avtobot22/{i['name']}@{resolved[i['name']]}" for i in images}:
        raise ReleaseError("stored release and registry image tags disagree")
    for key, value in expected_metadata.items():
        if manifest.get(key) != value:
            raise ReleaseError(f"stored release metadata disagrees: {key}")
    if not manifest.get("licenses", {}).get("images") or not manifest["licenses"].get("frontend_npm"):
        raise ReleaseError("stored release has no license inventory")


def validate_ci_metadata(manifest, images, resolved):
    targets = {image["target"] for image in images if image.get("target")}
    for field in ("ci_profiles", "config_hashes", "rule_hashes", "rule_sources"):
        values = manifest.get(field, {})
        if values.keys() != targets or not all(values.values()):
            raise ReleaseError(f"incomplete release metadata: {field}")
    parsers = manifest.get("parser_versions", {})
    if not parsers or not all(parsers.values()):
        raise ReleaseError("incomplete release metadata: parser_versions")
    schemas = manifest.get("manifest_schema_versions", {})
    if schemas.keys() != {"scan_manifest", "execution_manifest"} or not all(schemas.values()):
        raise ReleaseError("incomplete release metadata: manifest_schema_versions")
    if "trivy-default" in targets and not all(manifest.get("trivy_database", {}).get(key)
                                               for key in ("version", "published_at", "oci_reference")):
        raise ReleaseError("incomplete release metadata: trivy_database")

    ci_tools = manifest.get("ci_tools", {})
    if ci_tools.keys() != {image["name"] for image in images if is_ci_image(image)}:
        raise ReleaseError("incomplete release metadata: ci_tools")
    for name, tools in ci_tools.items():
        target = name.removeprefix("craftpulse-ci-")
        profile = manifest["ci_profiles"].get(target, {})
        versions = {"craftpulse-ci": manifest["commit_sha"], **profile.get("tool_versions", {})}
        if (profile and len(versions) == 1) or tools.keys() != versions.keys() or any(
                not version or tools[tool].get("version") != version
                or tools[tool].get("image_digest") != resolved[name]
                or not DIGEST.fullmatch(tools[tool].get("digest", ""))
                for tool, version in versions.items()):
            raise ReleaseError(f"incomplete or inconsistent tool inventory: {name}")


def image_licenses(sbom):
    return sorted([{"name": package["name"], "version": package.get("version", ""),
                    "type": package["type"], "purl": package.get("purl", ""),
                    "licenses": sorted({license.get("spdxExpression") or license.get("value") or "NOASSERTION"
                                        for license in package.get("licenses", [])}) or ["NOASSERTION"]}
                   for package in sbom["artifacts"]], key=lambda package: (package["type"], package["name"], package["version"]))


def npm_licenses(lock):
    packages = []
    for path, package in sorted(lock["packages"].items()):
        if "node_modules/" not in path or package.get("link"):
            continue
        packages.append({"name": path.rsplit("node_modules/", 1)[1], "version": package["version"],
                         "license": package.get("license") or "NOASSERTION", "dev": bool(package.get("dev"))})
    if not packages:
        raise ReleaseError("empty npm license inventory")
    return packages


def scan(images, references, output, tools):
    failed = []
    licenses = {}
    for image in images:
        name = image["name"]
        report = output / f"{name}.trivy.json"
        try:
            run([str(tools / "trivy"), "image", "--image-src", "docker", "--scanners", "vuln", "--severity", "HIGH,CRITICAL",
                 "--exit-code", "1", "--format", "json", "--output", str(report), references[name]])
        except subprocess.CalledProcessError:
            failed.append(name)
        sbom = output / f"{name}.syft.json"
        run([str(tools / "syft"), "scan", f"docker:{references[name]}", "-o", f"syft-json={sbom}"],
            extra_env={"SYFT_GOLANG_SEARCH_REMOTE_LICENSES": "true"})
        licenses[name] = image_licenses(read_json(sbom))
    if failed:
        raise ReleaseError("Trivy blocked publication: " + ", ".join(failed))
    return licenses


def publish_images(images, sha, references, resolved, registry):
    for image in images:
        name = image["name"]
        current = registry.resolve(name, sha)
        if resolved[name]:
            if current != resolved[name]:
                raise ReleaseError(f"published tag changed: {name}")
            continue
        if current:
            raise ReleaseError(f"tag appeared during build: {name}; rerun to scan that digest")
        scanned_id = run(["docker", "image", "inspect", "--format", "{{.Id}}", references[name]], capture=True)
        run(["docker", "push", references[name]])
        resolved[name] = registry.resolve(name, sha)
        if not resolved[name]:
            raise ReleaseError(f"published digest missing: {name}")
        published = f"ghcr.io/avtobot22/{name}@{resolved[name]}"
        run(["docker", "pull", "--platform", "linux/amd64", published])
        published_id = run(["docker", "image", "inspect", "--format", "{{.Id}}", published], capture=True)
        if published_id != scanned_id:
            raise ReleaseError(f"published image differs from scanned image: {name}")


def release(sha, output, tools, root=ROOT):
    if (root / ".git").exists() or os.environ.get("GITHUB_EVENT_NAME") != "push":
        source_sha = run(["git", "rev-parse", "HEAD"], cwd=root, capture=True)
    else:
        # The read-only job checks out and archives GITHUB_SHA before handing it to publication.
        source_sha = os.environ.get("GITHUB_SHA")
    if not SHA.fullmatch(sha) or source_sha != sha:
        raise ReleaseError("checkout does not match release SHA")
    if os.environ.get("GITHUB_REPOSITORY") != REPOSITORY:
        raise ReleaseError("release is limited to its source repository")
    password = os.environ["RELEASE_TOKEN"]
    actor = os.environ["GITHUB_ACTOR"]
    output.mkdir(parents=True, exist_ok=True)
    images = plan(root)
    expected_metadata = metadata(root, images)
    registry = Registry(actor, password)
    run(["docker", "login", "ghcr.io", "--username", actor, "--password-stdin"], input_text=password)
    resolved = {image["name"]: registry.resolve(image["name"], sha) for image in images}
    manifest_digest = registry.resolve("craftpulse-release", sha)
    original = None
    if manifest_digest:
        original_dir = output / "original"
        run([str(tools / "oras"), "pull", "--output", str(original_dir),
             f"ghcr.io/avtobot22/craftpulse-release@{manifest_digest}"])
        original = read_json(original_dir / "release-manifest.json")
        validate_original(original, sha, images, resolved, {})
    references = {}
    for image in images:
        name = image["name"]
        reference = f"ghcr.io/avtobot22/{name}"
        if resolved[name]:
            reference += "@" + resolved[name]
            run(["docker", "pull", "--platform", "linux/amd64", reference])
        else:
            reference += ":" + sha
            build(image, sha, reference, root)
        labels = json.loads(run(["docker", "image", "inspect", "--format", "{{json .Config.Labels}}", reference], capture=True))
        if labels.get("org.opencontainers.image.revision") != sha:
            raise ReleaseError(f"image revision does not match release: {name}")
        if image.get("adapter"):
            smoke_adapter(reference)
        if is_ci_image(image):
            check_profile_image(image, root, reference)
        references[name] = reference
    check_demo(references)
    manifest = {"schema_version": 1, "commit_sha": sha, **expected_metadata}
    release_profile_metadata(root, images, references, manifest)
    licenses = scan(images, references, output, tools)
    new_images = {name for name, digest in resolved.items() if not digest}
    publish_images(images, sha, references, resolved, registry)
    manifest["images"] = {i["name"]: f"ghcr.io/avtobot22/{i['name']}@{resolved[i['name']]}" for i in images}
    for name, tools_metadata in manifest["ci_tools"].items():
        for tool in tools_metadata.values():
            tool["image_digest"] = resolved[name]
    validate_ci_metadata(manifest, images, resolved)
    # Pre-push fixtures gate the SHA tags. The same checks on the pulled images gate the manifest.
    for image in images:
        name = image["name"]
        if name in new_images and is_ci_image(image):
            check_profile_image(image, root, manifest["images"][name])
    catalog = release_catalog(manifest)
    manifest_path = output / "release-manifest.json"
    catalog_path = output / "check-profiles.yaml"
    if original:
        validate_original(original, sha, images, resolved, manifest)
        original_catalog = output / "original/check-profiles.yaml"
        if read_json(original_catalog) != catalog:
            raise ReleaseError("stored profile catalog disagrees with the manifest")
        shutil.copyfile(output / "original/release-manifest.json", manifest_path)
        shutil.copyfile(original_catalog, catalog_path)
    else:
        manifest["licenses"] = {"images": licenses, "frontend_npm": npm_licenses(read_json(root / "frontend/package-lock.json"))}
        write_json(manifest_path, manifest)
        write_json(catalog_path, catalog)
    subjects = [manifest["images"][image["name"]].split("@sha256:") for image in images if is_ci_image(image)]
    (output / "ci-subjects.sha256").write_text("".join(f"{digest}  {name}\n" for name, digest in subjects))


def require_attestation_job(sha):
    if (os.environ.get("GITHUB_REPOSITORY") != REPOSITORY or os.environ.get("GITHUB_SHA") != sha
            or os.environ.get("GITHUB_EVENT_NAME") != "push" or os.environ.get("GITHUB_REF") != "refs/heads/main"
            or not SHA.fullmatch(sha) or not os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN")):
        raise ReleaseError("publication requires the attestation-enabled release job for a push to main")


def publish_manifest(sha, output, tools, root=ROOT):
    require_attestation_job(sha)
    registry = Registry(os.environ["GITHUB_ACTOR"], os.environ["RELEASE_TOKEN"])
    images = plan(root)
    resolved = {image["name"]: registry.resolve(image["name"], sha) for image in images}
    manifest = read_json(output / "release-manifest.json")
    validate_original(manifest, sha, images, resolved, {})
    validate_ci_metadata(manifest, images, resolved)
    if read_json(output / "check-profiles.yaml") != release_catalog(manifest):
        raise ReleaseError("profile catalog disagrees with the manifest")
    release_digest = registry.resolve("craftpulse-release", sha)
    if release_digest:
        with tempfile.TemporaryDirectory(dir=output) as directory:
            run([str(tools / "oras"), "pull", "--output", directory,
                 f"ghcr.io/avtobot22/craftpulse-release@{release_digest}"])
            for file in ("release-manifest.json", "check-profiles.yaml"):
                if (Path(directory) / file).read_bytes() != (output / file).read_bytes():
                    raise ReleaseError(f"stored release artifact differs: {file}")
    else:
        run([str(tools / "oras"), "push", "--artifact-type", MANIFEST_TYPE,
             "--annotation", f"org.opencontainers.image.source=https://github.com/{REPOSITORY}",
             "--annotation", f"org.opencontainers.image.revision={sha}",
             f"ghcr.io/avtobot22/craftpulse-release:{sha}", f"release-manifest.json:{MANIFEST_TYPE}",
             "check-profiles.yaml:application/yaml"], cwd=output)
    print(f"Release manifest: ghcr.io/avtobot22/craftpulse-release:{sha}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["plan", "check", "build-server", "build-frontend",
                                           "build-adapters", "build-ci", "install-tools", "release", "publish-manifest"])
    parser.add_argument("--sha", default="0" * 40)
    parser.add_argument("--output", type=Path, default=ROOT / "build/release")
    parser.add_argument("--tools", type=Path, default=ROOT / "build/release-tools")
    args = parser.parse_args()
    try:
        if args.command == "plan":
            print(json.dumps(plan(), indent=2))
        elif args.command == "check":
            print(json.dumps(metadata(ROOT, plan()), indent=2))
            npm_licenses(read_json(ROOT / "frontend/package-lock.json"))
        elif args.command == "build-server":
            build({"name": "craftpulse-server", "context": "backend",
                   "dockerfile": "backend/Dockerfile"}, args.sha, f"craftpulse-server:{args.sha}")
        elif args.command == "build-frontend":
            build({"name": "craftpulse-frontend", "context": "frontend",
                   "dockerfile": "frontend/Dockerfile"}, args.sha, "craftpulse-frontend:ci")
        elif args.command == "build-adapters":
            for image in plan():
                if image.get("adapter"):
                    reference = f"{image['name']}:check"
                    build(image, args.sha, reference)
                    smoke_adapter(reference)
        elif args.command == "build-ci":
            check_ci_images(args.sha)
        elif args.command == "install-tools":
            install_tools(args.tools.resolve())
        elif args.command == "release":
            require_attestation_job(args.sha)
            release(args.sha, args.output.resolve(), args.tools.resolve())
        else:
            publish_manifest(args.sha, args.output.resolve(), args.tools.resolve())
    except (ReleaseError, subprocess.CalledProcessError, urllib.error.URLError, OSError, ValueError, KeyError, RuntimeError) as error:
        # URLs, response bodies, command environments and credentials never enter this message.
        detail = str(error) if type(error) in (ReleaseError, RuntimeError) else type(error).__name__
        print(f"OCI release failed: {detail}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
