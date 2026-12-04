"""Git measurements for the source files of one versioned code inventory."""

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from itertools import combinations
from math import ceil
import json
import os
import re
import subprocess

DAY = 86400
GIT_LIMIT = 32 * 1024 * 1024
MAX_COMMITS = 5000
SHA = r"(?:[a-f0-9]{40}|[a-f0-9]{64})"
REVERT = re.compile(r"^This reverts commit (" + SHA + r")\.?\s*$", re.M)
FOLLOWUP = re.compile(r"^Fixes-Revert:\s*(" + SHA + r")\s*$", re.M | re.I)


def git_bytes(*args, limit=GIT_LIMIT):
    # All arguments come from this analyzer or validated Git object IDs. No network
    # or repository-provided diff programs are needed to measure a local checkout.
    env = dict(
        os.environ,
        GIT_NO_LAZY_FETCH="1",
        GIT_TERMINAL_PROMPT="0",
        GIT_CONFIG_GLOBAL=os.devnull,
        GIT_CONFIG_NOSYSTEM="1",
        GIT_ALLOW_PROTOCOL="",
        GIT_NO_REPLACE_OBJECTS="1",
    )
    cmd = [
        "git",
        "-c",
        "safe.directory=" + os.path.realpath(os.getcwd()),
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "log.showSignature=false",
        *args,
    ]
    with subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        stdin=subprocess.DEVNULL,
        env=env,
    ) as proc:
        data = proc.stdout.read(limit + 1)
        if len(data) > limit:
            proc.kill()
            raise ValueError("history_limit")
        if proc.wait():
            raise ValueError("git_unavailable")
        return data


def identities(head):
    try:
        raw = json.loads(
            git_bytes("show", head + ":.craftpulse/git-identities.json", limit=262144)
        )
    except (ValueError, UnicodeError):
        return {}
    if not isinstance(raw, dict):
        return {}
    return {
        email.lower(): entry
        for email, entry in raw.items()
        if isinstance(entry, dict)
        and entry.get("kind") in ("human", "bot")
        and isinstance(entry.get("id"), str)
        and entry["id"]
    }


def numstat(parts, files):
    changes = {}
    records = iter(parts)
    for record in records:
        if not record:
            continue
        adds, removes, path = record.lstrip(b"\n").split(b"\t", 2)
        if not path:  # -z --find-renames reports the old and new names in two fields.
            old, path = next(records), next(records)
            if path not in files and old in files:
                path = old
        if path in files:
            changes[files[path]] = None if adds == b"-" else (int(adds), int(removes))
    return changes


def commits(head, since, files, people, first_parent):
    flags = ["--first-parent"] if first_parent else []
    # --since-as-filter also walks ancestors of commits with out-of-order clocks.
    data = git_bytes(
        "log",
        *flags,
        "--since-as-filter=@" + str(since),
        "--max-count=" + str(MAX_COMMITS + 1),
        "--diff-merges=first-parent",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--numstat",
        "-z",
        "--format=%x00cp-commit%x00%H%x00%ct%x00%P%x00%aE%x00%B",
        head,
        "--",
    )
    parts = iter(data.split(b"\0"))
    rows = []
    for field in parts:
        if not field:
            continue
        if field != b"cp-commit":
            raise ValueError("invalid_history")
        sha, stamp, parents, email, body = (next(parts) for _ in range(5))
        stats = []
        for field in parts:
            if not field:
                break
            stats.append(field)
        touched = numstat(stats, files)
        text = body.decode(errors="replace")
        person = people.get(email.decode(errors="replace").lower(), {})
        rows.append(
            dict(
                sha=sha.decode(),
                ts=int(stamp),
                merge=len(parents.split()) > 1,
                root=not parents,
                person=person.get("id"),
                kind=person.get("kind", "unknown"),
                files=touched,
                mass=len(stats) > 50,
                revert=REVERT.findall(text),
                fixes=[s.lower() for s in FOLLOWUP.findall(text)],
            )
        )
    if len(rows) > MAX_COMMITS:
        raise ValueError("history_limit")
    return rows


def fact(path="", sha="", detail="", other="", related="", value=None):
    return {
        k: v
        for k, v in (
            ("path", path),
            ("sha", sha),
            ("detail", detail),
            ("other_path", other),
            ("related_sha", related),
            ("value", value),
        )
        if v is not None and v != ""
    }


def history_report(paths, complexity, nloc):
    head = git_bytes("rev-parse", "--verify", "HEAD^{commit}").decode().strip()
    if not re.fullmatch(SHA, head):
        raise ValueError("invalid_history")
    end = int(git_bytes("show", "-s", "--format=%ct", head)) + 1
    result = dict(sha=head, end=end, partial=False, rows=[], reverts=[])
    if git_bytes("rev-parse", "--is-shallow-repository").strip() != b"false":
        result.update(partial=True, reason="shallow_history")
        return result
    files = {os.fsencode(p): p for p in paths}
    people = identities(head)
    try:
        ignored_revs = {
            line.split(b"#", 1)[0].strip().decode()
            for line in git_bytes(
                "show", head + ":.git-blame-ignore-revs", limit=262144
            ).splitlines()
        }
    except (ValueError, UnicodeError):
        ignored_revs = set()
    start = end - 90 * DAY
    first = commits(head, start, files, people, True)
    all_reachable = commits(head, start, files, people, False)
    first = [c for c in first if start <= c["ts"] < end]
    all_reachable = [c for c in all_reachable if start <= c["ts"] < end]
    # First-parent history can have multiple roots after unrelated histories merge.
    # An older ancestor outside the window makes the whole window observable.
    oldest = start
    if any(c["root"] for c in all_reachable):
        roots = git_bytes("rev-list", "--max-parents=0", head).splitlines()
        oldest = min(int(t) for t in git_bytes(
            "show", "-s", "--format=%ct", *(root.decode() for root in roots)
        ).splitlines())
    fix = defaultdict(list)
    for c in first:
        for target in c["fixes"]:
            fix[target].append(c)
    for c in first:
        if not c["files"]:
            continue
        for original in c["revert"]:
            if not is_ancestor(original, c["sha"]):
                continue
            # first-parent log is in descendant-before-parent traversal order below;
            # verify ancestry when claiming a later explicitly linked fix.
            follow = next(
                (
                    f
                    for f in fix[c["sha"]]
                    if f["sha"] != c["sha"] and is_ancestor(c["sha"], f["sha"])
                ),
                None,
            )
            result["reverts"].append(
                dict(
                    sha=c["sha"],
                    original=original,
                    path=min(c["files"]),
                    **({"fix": follow["sha"]} if follow else {}),
                )
            )
            if len(result["reverts"]) >= 30:
                break
        if len(result["reverts"]) >= 30:
            break

    def add(mid, key, days, value, n, evidence=(), missing=0):
        result["rows"].append(
            dict(
                id=mid,
                measure=key,
                days=days,
                value=value,
                samples=n,
                missing=missing,
                evidence=list(evidence)[:12],
            )
        )

    for days in (30, 90):
        since = end - days * DAY
        cohort = [c for c in first if c["ts"] >= since and c["files"]]
        reachable = [c for c in all_reachable if c["ts"] >= since and c["files"]]
        for kind in ("human", "bot", "unknown", "merge"):
            matching = [
                c
                for c in reachable
                if (c["merge"] if kind == "merge" else c["kind"] == kind)
            ]
            add(
                "A01",
                kind,
                days,
                len(matching),
                len(reachable),
                [fact(sha=c["sha"], path=min(c["files"])) for c in matching[:12]],
            )
        touches, churn, owners, by_author = (
            Counter(),
            Counter(),
            defaultdict(Counter),
            Counter(),
        )
        pairs, pair_touches = Counter(), Counter()
        pair_limit = False
        unknown_touches = Counter()
        for c in cohort:
            for path, stats in c["files"].items():
                touches[path] += 1
                if stats is not None:
                    churn[path] += sum(stats)
                if c["kind"] == "human":
                    owners[path][c["person"]] += 1
                    by_author[c["person"]] += 1
                elif c["kind"] == "unknown":
                    unknown_touches[path] += 1
            if (
                days == 90
                and not pair_limit
                and not c["mass"]
                and not c["merge"]
                and c["sha"] not in ignored_revs
            ):
                pair_touches.update(c["files"].keys())
                pairs.update(combinations(sorted(c["files"]), 2))
                if len(pairs) > 200000:
                    pair_limit = True
                    pairs.clear()

        def top(counter):
            return [fact(path=p, value=v) for p, v in counter.most_common(12)]

        add("C18", "touches", days, sum(touches.values()), len(cohort), top(touches))
        add("C18", "churn", days, sum(churn.values()), len(cohort), top(churn))
        k = ceil(len(churn) / 10)
        add(
            "C19",
            "top_decile",
            days,
            ratio(sum(v for _, v in churn.most_common(k)), sum(churn.values())),
            len(churn),
            top(churn),
        )
        share = Counter(
            {
                p: max(counts.values()) / sum(counts.values())
                for p, counts in owners.items()
            }
        )
        add(
            "C23",
            "highest_file_share",
            days,
            max(share.values(), default=None),
            len(share),
            top(share),
            sum(unknown_touches.values()),
        )
        leaders = []
        for rank, (author, count) in enumerate(by_author.most_common(3), 1):
            example = max(
                (path for path in owners if owners[path][author]),
                key=lambda path: owners[path][author],
            )
            leaders.append(fact(path=example, value=count, detail=f"rank={rank}"))
        for k in (1, 3):
            add(
                "A17",
                "top_" + str(k),
                days,
                ratio(
                    sum(v for _, v in by_author.most_common(k)), sum(by_author.values())
                ),
                sum(by_author.values()),
                leaders[:k],
                sum(unknown_touches.values()),
            )
        base = (
            git_bytes(
                "rev-list", "--first-parent", "-1", "--before=@" + str(since - 1), head
            )
            .decode()
            .strip()
        )
        if not base:
            base = git_bytes("hash-object", "-t", "tree", "--stdin").decode().strip()
        raw = git_bytes(
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--find-renames=50%",
            "--numstat",
            "-z",
            base,
            head,
            "--",
        )
        diff = numstat(raw.split(b"\0"), files)
        links = [fact(path=p, sha=head, related=base) for p in sorted(diff)[:12]]
        add("A02", "files", days, len(diff), len(files), links)
        for key, index in (("added", 0), ("deleted", 1), ("binary", None)):
            values = Counter(
                {
                    p: (int(v is None) if index is None else v[index] if v else 0)
                    for p, v in diff.items()
                }
            )
            add("A03", key, days, sum(values.values()), len(diff), top(values))
        # Count only complete UTC Monday–Sunday weeks after the earliest observable commit.
        boundary = max(since, oldest)
        day = datetime.fromtimestamp(boundary, timezone.utc)
        monday = (day - timedelta(days=day.weekday())).replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        if monday.timestamp() < boundary:
            monday += timedelta(days=7)
        weeks = human_weeks = unknown_weeks = 0
        weekly = []
        while int(monday.timestamp()) + 7 * DAY <= end:
            a = int(monday.timestamp())
            interval = [c for c in reachable if a <= c["ts"] < a + 7 * DAY]
            kinds = {c["kind"] for c in interval}
            sample = next((c for c in interval if c["kind"] == "human"), None)
            if sample:
                weekly.append(
                    fact(
                        path=min(sample["files"]),
                        sha=sample["sha"],
                        detail=monday.date().isoformat(),
                    )
                )
            weeks += 1
            human_weeks += int("human" in kinds)
            unknown_weeks += int("human" not in kinds and "unknown" in kinds)
            monday += timedelta(days=7)
        add(
            "A04",
            "active_weeks",
            days,
            ratio(human_weeks, weeks) if weeks > unknown_weeks else None,
            weeks,
            weekly,
            missing=unknown_weeks,
        )
        if days == 90:
            ranked = []
            measured = set(complexity)
            ranked_touches = sorted(touches[p] for p in measured)
            ranked_cc = sorted(complexity[p] for p in measured)
            from bisect import bisect_right

            for p in sorted(measured):
                if touches[p]:
                    score = (
                        bisect_right(ranked_touches, touches[p])
                        * bisect_right(ranked_cc, complexity[p])
                    ) / len(measured) ** 2
                    ranked.append(
                        fact(
                            path=p,
                            sha=head,
                            value=score,
                            detail=f"touches={touches[p]}; max_cc={complexity[p]}; nloc={nloc[p]}",
                        )
                    )
            ranked.sort(key=lambda e: -e["value"])
            add("C20", "hotspots", days, len(ranked), len(measured), ranked)
            coupled = []
            for (p, q), support in pairs.items():
                if support >= 5:
                    union = pair_touches[p] + pair_touches[q] - support
                    coupled.append(
                        fact(
                            path=p,
                            other=q,
                            value=support / union,
                            detail=f"support={support}; union={union}",
                        )
                    )
            coupled.sort(key=lambda e: (-e["value"], e["path"], e["other_path"]))
            add(
                "C21",
                "coupled_pairs",
                days,
                None if pair_limit else len(coupled),
                len(cohort),
                coupled,
            )
    # Keep unusually long paths and large repositories inside the intake budget.
    while len(json.dumps(result, ensure_ascii=True)) > 900000:
        candidates = [m["evidence"] for m in result["rows"] if m["evidence"]]
        if not candidates:
            break
        max(candidates, key=len).pop()
    return result


def ratio(n, d):
    return n / d if d else None


def is_ancestor(base, head):
    try:
        git_bytes("merge-base", "--is-ancestor", base, head)
        return True
    except ValueError:
        return False


def measure_history(paths, complexity, nloc):
    try:
        return history_report(paths, complexity, nloc)
    except (ValueError, OSError, StopIteration, UnicodeError) as err:
        try:
            head = git_bytes("rev-parse", "--verify", "HEAD^{commit}").decode().strip()
            end = int(git_bytes("show", "-s", "--format=%ct", head)) + 1
        except (ValueError, OSError):
            return None
        reason = (
            "history_limit" if str(err) == "history_limit" else "history_unavailable"
        )
        return dict(sha=head, end=end, partial=True, reason=reason, rows=[], reverts=[])
