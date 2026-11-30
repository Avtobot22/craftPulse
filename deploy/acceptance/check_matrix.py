#!/usr/bin/env python3
"""Build the Markdown acceptance matrix and verify the evidence for one release."""

import argparse
from datetime import datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory


CATALOG = Path(__file__).with_name("matrix.md")
REQUIREMENTS = [f"AC-{n:02d}" for n in range(1, 19)] + [f"NFR-{n:02d}" for n in range(1, 10)]
MANIFESTS = ("release", "stand", "dataset")
OUTCOMES = ("выполнено", "не выполнено", "не проверено")
SHA = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"[0-9a-f]{64}")
TIMESTAMP = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?"
    r"(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])"
)
CONTROL_BYTES = re.compile(rb"[\x00-\x08\x0b\x0c\x0e-\x1f]")
TOKEN_PATTERNS = re.compile(
    rb"\b(?:gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[a-zA-Z0-9_]{30,}|"
    rb"glpat-[a-zA-Z0-9_-]{20,}|ATATT[a-zA-Z0-9_=-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|"
    rb"xox[baprs]-[a-zA-Z0-9-]{15,}|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+)\b|"
    rb"(?i:\b(?:bearer|basic)[ \t]+[a-z0-9_.+/=-]{16,})|"
    rb"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----",
)


def matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def timestamp(value):
    if not matches(TIMESTAMP, value):
        return False
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
        return True
    except ValueError:
        return False


def digest(path):
    with path.open("rb") as stream:
        result = sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def unique_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def read_object(path):
    value = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_keys)
    if not isinstance(value, dict):
        raise ValueError("expected JSON object")
    return value


def walk_error(error):
    raise error


def scan(root, secret_files):
    """Return aggregate counts only, so diagnostics cannot expose values or paths."""
    known = set()
    for path in secret_files:
        if path.resolve().is_relative_to(root):
            raise ValueError("файлы секретов должны находиться вне каталога свидетельств")
        value = path.read_bytes().rstrip(b"\r\n")
        if not value.strip():
            raise ValueError("пустой файл секретов")
        # Files may contain a single multiline secret or an inventory with one value per line.
        for item in [value, *value.splitlines()]:
            if item.strip():
                known.add(item)
                decoded = item.decode("utf-8")
                known.update(json.dumps(decoded, ensure_ascii=mode)[1:-1].encode()
                             for mode in (True, False))

    literal_hits = token_hits = binary_files = 0
    for directory, subdirs, names in os.walk(root, onerror=walk_error):
        file_names = set(names)
        for name in [*subdirs, *names]:
            path = Path(directory) / name
            if path.is_symlink() or (name in file_names and not path.is_file()):
                raise ValueError("в пакете допустимы только обычные файлы и каталоги")
            parts = [path.relative_to(root).as_posix().encode()]
            if name in file_names:
                data = path.read_bytes()
                if CONTROL_BYTES.search(data):
                    binary_files += 1
                else:
                    try:
                        data.decode("utf-8")
                    except UnicodeDecodeError:
                        binary_files += 1
                parts.append(data)
            literal_hits += any(secret in part for part in parts for secret in known)
            token_hits += any(TOKEN_PATTERNS.search(part) for part in parts)
    return literal_hits, token_hits, binary_files


def check_runtime_images(runtime, images, errors):
    if not isinstance(runtime, dict):
        errors.append("stand-manifest.json: требуется runtime_images с образами работающих контейнеров")
        return
    profile = "craftpulse-profile-d-"
    if any(name.startswith(profile) for name in runtime):
        services = {f"{profile}{service}-1": image for service, image in (
            ("api", "craftpulse-server"), ("worker", "craftpulse-server"), ("nginx", "craftpulse-frontend"),
            ("adapter-git", "craftpulse-adapter-git"),
        )}
        for name in runtime:
            adapter = re.fullmatch(r"craftpulse-profile-d-adapter-([a-z0-9]+)-1", name)
            if adapter:
                services[name] = f"craftpulse-adapter-{adapter[1]}"
    else:
        services = {f"craftpulse-product-{service}-1": image for service, image in (
            ("server", "craftpulse-server"), ("worker", "craftpulse-server"), ("frontend", "craftpulse-frontend"),
        )}
    for container, image in services.items():
        expected = images.get(image)
        if expected is None or runtime.get(container) != expected:
            errors.append(f"stand-manifest.json: digest {container} отсутствует или отличается от выпуска")


def load_metadata(root, errors):
    documents, hashes = {}, {}
    for name in (*MANIFESTS, "installation-protocol"):
        suffix = "-manifest" if name in MANIFESTS else ""
        path = root / f"{name}{suffix}.json"
        try:
            documents[name] = read_object(path)
            if name in MANIFESTS:
                hashes[name] = digest(path)
        except (OSError, ValueError):
            errors.append(f"{path.name}: файл отсутствует, недоступен или содержит неверный JSON")
            documents[name] = {}

    release = documents["release"]
    build = release.get("commit_sha")
    if not matches(SHA, build):
        errors.append("release-manifest.json: отсутствует полный commit_sha")
        build = None
    images = release.get("images")
    required_images = {"craftpulse-server", "craftpulse-frontend", "craftpulse-ci"}
    if (not isinstance(images, dict) or not required_images.issubset(images)
            or not any(name.startswith("craftpulse-adapter-") for name in images)
            or not all(isinstance(ref, str) and re.fullmatch(r"[^\s@]+@sha256:[0-9a-f]{64}", ref)
                       for ref in images.values())):
        errors.append("release-manifest.json: неполный список образов или отсутствуют digest")
    tools = release.get("ci_tool_versions")
    if not isinstance(tools, dict) or not tools or not all(isinstance(v, str) and v for v in tools.values()):
        errors.append("release-manifest.json: отсутствуют версии инструментов профилей")

    stand = documents["stand"].get("craftpulse")
    if (not isinstance(stand, dict) or build is None
            or any(stand.get(key) != release.get(key) for key in ("commit_sha", "images", "ci_tool_versions"))):
        errors.append("stand-manifest.json: SHA, образы или версии инструментов отличаются от выпуска")
    if isinstance(images, dict):
        check_runtime_images(documents["stand"].get("runtime_images"), images, errors)
    protocol = documents["installation-protocol"]
    if build is None or protocol.get("release_sha") != build or protocol.get("outcome") != "passed":
        errors.append("installation-protocol.json: требуется успешный выкат с release_sha сборки приёмки")
    if not timestamp(documents["dataset"].get("as_of")):
        errors.append("dataset-manifest.json: отсутствует корректный as-of")

    return build, hashes


def s3_digest(bucket, key):
    with TemporaryDirectory(prefix="cp-evidence-") as directory:
        target = Path(directory) / "object"
        subprocess.run(
            ["aws", "s3api", "get-object", "--bucket", bucket, "--key", key, "--no-cli-pager", str(target)],
            check=True, timeout=300, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        return digest(target)


def check_evidence(root, requirement, build, bucket, item):
    if not isinstance(item, dict) or not matches(DIGEST, item.get("sha256")):
        return "отсутствует корректный SHA-256 свидетельства"
    locator = item.get("path")
    if not isinstance(locator, str) or not locator:
        return "отсутствует путь к свидетельству"

    try:
        if locator.startswith("s3://"):
            prefix = f"s3://{bucket}/{build}/{requirement}/"
            if not bucket or not build or not locator.startswith(prefix) or locator == prefix:
                return "внешнее свидетельство должно находиться в бакете и префиксе своей сборки и строки"
            key = locator[len(f"s3://{bucket}/"):]
            if not all(part not in ("", ".", "..") and re.fullmatch(r"[a-zA-Z0-9_.-]+", part)
                       for part in key.split("/")):
                return "некорректный ключ внешнего свидетельства"
            actual = s3_digest(bucket, key)
        else:
            path = root / "packages" / requirement / locator
            if any(part in ("", ".", "..") or "\\" in part for part in locator.split("/")) or locator == "row.json":
                return "локальное свидетельство должно находиться внутри пакета строки"
            if not path.is_file():
                return "локальное свидетельство отсутствует"
            actual = digest(path)
    except (OSError, subprocess.SubprocessError):
        return "свидетельство отсутствует или недоступно"
    if actual != item["sha256"]:
        return "SHA-256 свидетельства не совпадает"
    return None


def check_row(root, requirement, build, hashes, bucket, errors):
    record = Path("packages") / requirement / "row.json"
    path = root / record
    if not path.exists():
        errors.append(f"{requirement}: нет записи пакета (не проверено)")
        return "-", "не проверено", "-"
    try:
        row = read_object(path)
    except (OSError, ValueError):
        errors.append(f"{requirement}: неверный или недоступный row.json")
        return record.as_posix(), "ошибка проверки", "-"

    problems = []
    if row.get("requirement") != requirement:
        problems.append("requirement не соответствует каталогу пакета")
    row_build = row.get("build_id")
    previous = build is not None and matches(SHA, row_build) and row_build != build
    if previous:
        problems.append("build ID отличается от сборки приёмки")
    elif not matches(SHA, row_build):
        problems.append("отсутствует корректный build ID")
    row_hashes = row.get("manifest_sha256")
    for name in MANIFESTS:
        if not isinstance(row_hashes, dict) or not hashes.get(name) or row_hashes.get(name) != hashes[name]:
            problems.append(f"SHA-256 {name}-manifest.json не совпадает")
    as_of = row.get("as_of")
    if not timestamp(as_of):
        problems.append("отсутствует корректный as-of")
        as_of = "-"

    outcome = row.get("outcome")
    if outcome not in OUTCOMES:
        problems.append("неизвестный исход")
    elif outcome != "выполнено":
        problems.append(f"исход «{outcome}»")
    violations = row.get("violations")
    if not isinstance(violations, list) or not all(isinstance(item, str) and item.strip() for item in violations):
        problems.append("violations должен быть списком описаний нарушений")
    elif violations and outcome == "выполнено":
        problems.append("исход «выполнено» при наличии нарушений")

    evidence = row.get("evidence")
    if not isinstance(evidence, list) or (not evidence and outcome != "не проверено"):
        problems.append("отсутствует список свидетельств")
    else:
        for index, item in enumerate(evidence, 1):
            problem = check_evidence(root, requirement, row_build if matches(SHA, row_build) else None, bucket, item)
            if problem:
                problems.append(f"свидетельство {index}: {problem}")

    errors.extend(f"{requirement}: {problem}" for problem in problems)
    if previous:
        return record.as_posix(), "прежняя сборка", as_of
    if problems and outcome not in ("не выполнено", "не проверено"):
        return record.as_posix(), "ошибка проверки", as_of
    return record.as_posix(), outcome, as_of


def render(build, rows, errors):
    lines = [line for line in CATALOG.read_text(encoding="utf-8").splitlines() if line.startswith("|")]
    if [line.split("|")[1].strip() for line in lines[2:]] != REQUIREMENTS:
        raise ValueError("матрица должна содержать AC-01–AC-18 и NFR-01–NFR-09 по порядку")
    print(f"# Матрица приёмки MVP\n\nСборка: `{build or 'не определена'}`\n")
    print(f"Нарушений при проверке пакетов: {len(errors)}.\n")
    print(lines[0] + " Запись пакета | Исход | As-of |")
    print(lines[1] + "---|---|---|")
    for line, (record, outcome, as_of) in zip(lines[2:], rows):
        record = f"`{record}`" if record != "-" else record
        print(f"{line} {record} | {outcome} | {as_of} |")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence-dir", type=Path, required=True)
    parser.add_argument("--secret-file", type=Path, action="append", required=True,
                        help="plaintext secret file outside the evidence directory, repeatable")
    parser.add_argument("--evidence-bucket", help="private S3 bucket used by external references")
    args = parser.parse_args()
    root = args.evidence_dir.resolve()
    if not root.is_dir():
        sys.exit("Каталог свидетельств отсутствует")
    try:
        literals, tokens, binaries = scan(root, args.secret_file)
    except UnicodeError:
        sys.exit("Не удалось прочитать файл значений секретов в UTF-8")
    except ValueError as error:
        sys.exit(str(error))
    except OSError:
        sys.exit("Не удалось прочитать каталог свидетельств или файл значений секретов")
    print(f"Поиск секретов: совпадения со значениями стенда {literals}, шаблоны токенов {tokens}.",
          file=sys.stderr)
    if literals or tokens or binaries:
        sys.exit(f"Сборка матрицы остановлена. Двоичных файлов в локальном каталоге: {binaries}.")

    errors = []
    build, hashes = load_metadata(root, errors)
    if any(path.parent.name not in REQUIREMENTS for path in (root / "packages").glob("*/row.json")):
        errors.append("найдена запись пакета с неизвестным требованием")
    rows = [check_row(root, req, build, hashes, args.evidence_bucket, errors) for req in REQUIREMENTS]
    render(build, rows, errors)
    for error in errors:
        print(error, file=sys.stderr)
    print(f"Нарушений: {len(errors)}.", file=sys.stderr)
    return int(bool(errors))


if __name__ == "__main__":
    sys.exit(main())
