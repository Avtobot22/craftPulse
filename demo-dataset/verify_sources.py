#!/usr/bin/env python3
"""Record or compare the five demo source inventories."""

import argparse
from collections import Counter
from hashlib import file_digest, sha256
import json
import os
from pathlib import Path
import sys
import tarfile

from source_inventory import JIRA_HISTORY_PAGE_SIZE, StandError, collectors, read_json, require


SOURCE_IDS = {"jira-cloud": "jira_cloud", "gitlab": "gitlab", "github": "github",
              "jenkins": "jenkins", "confluence-dc": "confluence_dc"}
CORE_KINDS = {"task", "merge_request", "ci_run", "git_document", "wiki_document"}
REQUIRED_VARIANTS = {
    "created-active", "intake-active-category", "blocked", "cancelled", "duplicate",
    "done-reopen-done", "size-change", "team-change", "old-open", "incomplete-history-page",
    "same-key-instances", "bot-response", "ambiguous-link", "head-without-scan", "report-other-sha",
}
CHANGE_VARIANTS = {
    "bot-response": {"gitlab", "github"},
    "ambiguous-link": {"gitlab", "github"},
    "head-without-scan": {"gitlab", "github"},
    "report-other-sha": {"gitlab", "github", "jenkins"},
}
MINIMUMS = {"task": 100, "merge_request": 10, "ci_run": 20,
            "git_document": 50, "wiki_document": 10}


def differing_fields(expected, actual, path=()):
    if isinstance(expected, dict) and isinstance(actual, dict):
        for field in sorted(expected.keys() | actual.keys()):
            current = (*path, field)
            if field not in expected:
                yield current, "extra"
            elif field not in actual:
                yield current, "missing"
            else:
                yield from differing_fields(expected[field], actual[field], current)
    elif expected != actual:
        yield path, "changed"


def show(value):
    print(json.dumps(value, ensure_ascii=False, sort_keys=True), flush=True)


def checked_file(root, path, digest):
    path = Path(path)
    require(path.parts and not path.is_absolute() and ".." not in path.parts, "invalid manifest file path")
    file = root / path
    require(file.resolve() == file and file.is_file(), "manifest file must be a regular file within the bundle")
    with file.open("rb") as stream:
        actual = file_digest(stream, "sha256").hexdigest()
    require(actual == digest, f"SHA-256 differs for {path}")
    return file


def read_manifest(path, inventory):
    manifest = read_json(path)
    require(manifest["schema_version"] == "1" and manifest.get("generator_version"), "unsupported manifest")
    root = path.resolve().parent
    require(not inventory.is_absolute() and ".." not in inventory.parts, "invalid inventory path")
    for section in ("cleaned_files", "expected_files", "import_packages"):
        require(manifest.get(section), f"manifest requires {section}")
        for name, digest in manifest[section].items():
            checked_file(root, name, digest)
    for part in ("accounts", "imports"):
        checked_file(root, manifest[part]["path"], manifest[part]["sha256"])
    require(inventory.as_posix() in manifest["cleaned_files"], "inventory is not bound to manifest")
    expected = read_json(root / inventory)
    require(expected["format"] == 1 and expected["as_of"] == manifest["as_of"], "inventory as-of differs")
    return manifest, expected


def check_scopes(data, expected):
    require(expected["scopes_sha256"] == sha256(data).hexdigest(),
            "source scopes differ from recorded scopes")


def locate(inventory, identity):
    namespace = identity["native_ns"]
    native = identity["native_id"]
    kind = identity["object_kind"]
    matches = []
    for scope, groups in inventory.items():
        if kind == "task_event":
            task = groups.get("task", {}).get(namespace)
            if task and (event := task["events"].get(native)):
                matches.append((scope, native, {**event, "sha": None, "key": task["key"], "url": task["url"]}))
            continue
        for identifier, row in groups.get(kind, {}).items():
            global_id = row.get("id", identifier)
            ids = {identifier, global_id, row.get("key")} - {None}
            if not namespace and native == global_id:
                matches.append((scope, identifier, row))
            elif namespace and namespace in (scope, row.get("native_ns")) and native in ids:
                matches.append((scope, identifier, row))
            elif not namespace and native in {f"{scope}/{key}" for key in ids}:
                matches.append((scope, identifier, row))
    return matches[0] if len(matches) == 1 else None


def check_bindings(manifest, live, failed):
    by_dataset = {}
    verified = set()
    counts = Counter()
    errors = 0
    for source in manifest["sources"]:
        provider = next((name for prefix, name in SOURCE_IDS.items()
                         if source["instance_id"].startswith(prefix + "-")), None)
        if provider not in live:
            continue
        for binding in source["objects"]:
            identity = binding["identity"]
            kind = identity["object_kind"]
            if kind not in CORE_KINDS and not (provider == "jira_cloud" and kind == "task_event"):
                continue
            difference = []
            match = locate(live[provider], identity)
            if match is None:
                difference.append("native identity")
            else:
                scope, identifier, row = match
                if binding["sha"] and binding["sha"] not in (row["sha"], row.get("revision")):
                    difference.append("sha")
                if row["event_time"] is not None and binding["event_time"]["utc"] != row["event_time"]:
                    difference.append("event_time")
            for field in difference:
                show({"source": provider, "dataset_id": binding["dataset_id"], "difference": field})
            errors += len(difference)
            if difference:
                continue
            if (provider, scope, kind, identifier) not in verified:
                verified.add((provider, scope, kind, identifier))
                counts[kind] += 1
            evidence = {
                "source": provider, "native_id": identity["native_id"],
                "native_ns": identity["native_ns"], "key": row["key"], "url": row["url"],
            }
            if provider == "jira_cloud" and kind == "task":
                # Each changelog entry can contain several field changes.
                evidence["changelog_entries"] = len({
                    event_id.split("/", 1)[0] for event_id, event in row["events"].items()
                    if "change_sha256" in event
                })
            by_dataset.setdefault(binding["dataset_id"], []).append(evidence)
    for provider in sorted(live.keys() - failed):
        if not any(key[0] == provider and key[2] in CORE_KINDS for key in verified):
            show({"source": provider, "difference": "no verified source bindings"})
            errors += 1
    return by_dataset, counts, errors


def compare(manifest, expected, actual, failed, imported):
    errors = len(failed)
    for name in sorted(expected):
        if name in failed:
            continue
        differences = list(differing_fields(expected[name], actual[name]))
        for path, kind in differences:
            show({"source": name, "path": path, "difference": kind})
        count = Counter()
        for groups in actual[name].values():
            for kind, records in groups.items():
                count[kind] += len(records)
                for row in records.values():
                    count["events"] += len(row.get("events", ())) + len(row.get("jobs", ()))
        show({"source": name, "differences": len(differences), "counts": count})
        errors += len(differences)
    by_dataset, counts, binding_errors = check_bindings(manifest, actual, failed)
    errors += binding_errors
    counts["task"] += len(imported)
    for kind, minimum in MINIMUMS.items():
        if counts[kind] < minimum:
            errors += 1
            show({"kind": kind, "verified": counts[kind], "minimum": minimum})
    variants = {row["variant_id"]: row["object_ids"] for row in manifest["variants"]}
    for variant in sorted(REQUIRED_VARIANTS | variants.keys()):
        links = [{"dataset_id": dataset_id, **item} for dataset_id in variants.get(variant, [])
                 for item in by_dataset.get(dataset_id, [])]
        objects = [{"dataset_id": dataset_id, **imported[dataset_id]}
                   for dataset_id in variants.get(variant, []) if dataset_id in imported]
        allowed = CHANGE_VARIANTS.get(variant, {"jira_cloud"})
        missing = variant in REQUIRED_VARIANTS and not any(link["source"] in allowed for link in links)
        report = {"variant": variant, "objects": links + objects}
        if variant == "same-key-instances":
            missing = missing or not ({obj["key"] for obj in objects} & {link["key"] for link in links})
        if variant == "incomplete-history-page":
            missing = not any(link.get("changelog_entries", 0) > JIRA_HISTORY_PAGE_SIZE for link in links)
            if missing:
                report["reason"] = (
                    f"no verified Jira task has a second changelog page at page size {JIRA_HISTORY_PAGE_SIZE}"
                )
        if variant == "multi-period-history" and len({x["dataset_id"] for x in links
                                                       if x["source"] == "jira_cloud"}) < 20:
            missing = True
        errors += missing
        show({**report, "differences": int(missing)})
    if "multi-period-history" not in variants:
        show({"variant": "multi-period-history", "differences": 1})
        errors += 1
    show({"differences": errors, "verified_objects": counts})
    return int(bool(errors))


def read_import_tasks(root, manifest):
    imported = read_json(root / manifest["imports"]["path"])
    require(imported["period"] == manifest["period"] and imported["as_of"] == manifest["as_of"],
            "import period differs")
    path = Path(manifest["imports"]["path"]).parent
    tasks = {}
    bundle = imported["bundles"]["tasks"]
    gaps = {item["native_id"] for item in bundle["variants"]["incomplete-history-page"]}
    for package in bundle["packages"]:
        if package["manifest"]["schema_id"] != "tasks":
            continue
        name = (path / package["path"]).as_posix()
        digest = package["sha256"]
        require(manifest["import_packages"].get(name) == digest, "unverified task package")
        require(package["expected_receipt"]["rejected_count"] == 0, "invalid baseline task package")
        with tarfile.open(checked_file(root, name, digest), "r:gz") as archive:
            records = archive.getmember("records.jsonl")
            require(records.isfile() and records.size <= 100 * 1024 * 1024, "invalid task records entry")
            with archive.extractfile(records) as stream:
                for line in stream:
                    row = json.loads(line)
                    if row["record_kind"] != "task":
                        continue
                    native = row["native_id"]
                    require(native and native not in tasks, "duplicate or empty imported task ID")
                    tasks[native] = {"source": "universal", "native_id": native,
                                     "key": row["payload"]["task_key"], "package": name,
                                     "history_gap": native in gaps}
    require(tasks and gaps <= tasks.keys(), "incomplete import task inventory")
    return tasks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    record = commands.add_parser("record", help="read the fixture scopes into a new inventory file")
    record.add_argument("--scopes", required=True, type=Path, help="trusted operator configuration")
    record.add_argument("--model", required=True, type=Path)
    record.add_argument("--out", required=True, type=Path)
    verify = commands.add_parser("verify", help="compare live sources with a manifest-bound inventory")
    verify.add_argument("--manifest", required=True, type=Path)
    verify.add_argument("--inventory", type=Path, default=Path("source-inventory.json"))
    verify.add_argument("--scopes", required=True, type=Path, help="trusted operator configuration")
    args = parser.parse_args()
    scope_bytes = args.scopes.read_bytes()
    readers = collectors(json.loads(scope_bytes))
    if args.command == "verify":
        manifest, expected = read_manifest(args.manifest, args.inventory)
        check_scopes(scope_bytes, expected)
        require(expected["sources"].keys() == readers.keys(), "inventory lacks one or more required sources")
        imported = read_import_tasks(args.manifest.resolve().parent, manifest)
    elif args.out.exists():
        raise StandError("inventory output already exists")
    actual, failed = {}, set()
    for name, reader in readers.items():
        try:
            actual[name] = reader()
        except (StandError, ValueError, KeyError, TypeError, OSError, RuntimeError) as error:
            failed.add(name)
            show({"source": name, "error": str(error) if isinstance(error, StandError) else type(error).__name__})
    if args.command == "verify":
        return compare(manifest, expected["sources"], actual, failed, imported)
    if failed:
        return 1
    os.umask(0o077)
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump({"format": 1, "as_of": read_json(args.model)["as_of"],
                   "scopes_sha256": sha256(scope_bytes).hexdigest(), "sources": actual},
                  stream, ensure_ascii=False, indent=2, sort_keys=True)
        stream.write("\n")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except StandError as error:
        sys.exit(str(error))
    except (ValueError, KeyError, TypeError, OSError, tarfile.TarError) as error:
        sys.exit(f"Source verification failed while reading inputs ({type(error).__name__})")
