"""Check the API and worker from one image against disposable PostgreSQL."""
import argparse
import base64
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import time
import uuid

from oci_release import DIGEST, ROOT, schema_version


def docker(*args, check=True):
    return subprocess.run(["docker", *args], check=check, text=True, timeout=300,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE)


def verify_process(probe_container, container, service, expected_image_id, expected_sha, expected_schema):
    image_id = docker("inspect", "--format", "{{.Image}}", container).stdout.strip()
    if image_id != expected_image_id:
        raise RuntimeError(f"{service} runs {image_id}, expected {expected_image_id}")

    probe = ("exec", probe_container, "wget", "-q", "-T", "2", "-O", "-")
    endpoint = f"http://{container}:8080"
    for _ in range(60):
        ready = docker(*probe, endpoint + "/readyz", check=False)
        if ready.returncode == 0:
            break
        time.sleep(1)
    else:
        logs = docker("logs", container, check=False)
        raise RuntimeError(f"{service} did not become ready: " + logs.stdout + logs.stderr)
    version = json.loads(docker(*probe, endpoint + "/version").stdout)
    if version["commit_sha"] != expected_sha or version["schema_version"] != expected_schema:
        raise RuntimeError(f"{service} version disagrees with release: " + json.dumps(version))
    return version


def main():
    parser = argparse.ArgumentParser()
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--manifest", type=Path)
    source.add_argument("--image")
    parser.add_argument("--sha")
    parser.add_argument("--ci-image", help="craftpulse-ci image by digest for the catalog of check profiles")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    catalog = None
    if args.manifest:
        manifest = json.loads(args.manifest.read_text())
        args.image = manifest["images"]["craftpulse-server"]
        if not DIGEST.fullmatch(args.image.partition("@")[2]):
            parser.error("the released craftpulse-server image must be given by digest")
        args.ci_image = manifest["images"]["craftpulse-ci"]
        args.sha = manifest["commit_sha"]
        expected_schema = manifest["core_schema_version"]
        if "ci_profiles" in manifest:
            catalog = args.manifest.with_name("check-profiles.yaml").read_bytes()
    else:
        if not args.sha or not args.ci_image:
            parser.error("--sha and --ci-image are required with --image")
        expected_schema = schema_version(ROOT, "core")
    step_image, _, step_digest = args.ci_image.partition("@")
    if not DIGEST.fullmatch(step_digest):
        parser.error("the craftpulse-ci image must be given by digest")
    prefix = "craftpulse-83-" + uuid.uuid4().hex[:10]
    db, api, worker = (f"{prefix}-{service}" for service in ("db", "api", "worker"))
    try:
        with tempfile.TemporaryDirectory(prefix="craftpulse-83-secrets-") as temporary:
            directory = Path(temporary)
            directory.chmod(0o755)
            (directory / "password").write_text(secrets.token_urlsafe(24))
            (directory / "master").write_text(base64.b64encode(os.urandom(32)).decode())
            if catalog is not None:
                (directory / "check-profiles.yaml").write_bytes(catalog)
            else:
                (directory / "check-profiles.yaml").write_text(json.dumps(
                    {"version": 1, "step": {"image": step_image, "digest": step_digest}, "profiles": []}) + "\n")
            for path in directory.iterdir():
                path.chmod(0o444)
            init = directory / "init.sh"
            init.write_bytes((ROOT / "deploy/postgres/init.sh").read_bytes())
            init.chmod(0o555)
            docker("network", "create", prefix)
            docker("run", "-d", "--name", db, "--network", prefix,
                   "-v", str(directory) + ":/smoke:ro",
                   "-v", str(init) + ":/docker-entrypoint-initdb.d/init.sh:ro",
                   "-e", "POSTGRES_PASSWORD_FILE=/smoke/password",
                   "-e", "CRAFTPULSE_OWNER_PASSWORD_FILE=/smoke/password",
                   "-e", "CRAFTPULSE_APP_PASSWORD_FILE=/smoke/password",
                   "-e", "CRAFTPULSE_BACKUP_PASSWORD_FILE=/smoke/password",
                   "postgres:18-alpine")
            for _ in range(90):
                if docker("exec", db, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", check=False).returncode == 0:
                    break
                time.sleep(1)
            else:
                logs = docker("logs", db, check=False)
                raise RuntimeError("PostgreSQL did not become ready: " + logs.stdout + logs.stderr)
            common = ["--network", prefix, "-v", str(directory) + ":/smoke:ro",
                      "-e", "DATABASE_PASSWORD_FILE=/smoke/password",
                      "-e", "CORE_MASTER_KEY_FILE=/smoke/master",
                      "-e", "CORE_MASTER_KEY_VERSION=1",
                      "-e", "OBJECT_STORE_ENDPOINT=http://127.0.0.1:9000",
                      "-e", "OBJECT_STORE_BUCKET=smoke",
                      "-e", "OBJECT_STORE_ACCESS_KEY_ID=smoke",
                      "-e", "OBJECT_STORE_SECRET_ACCESS_KEY_FILE=/smoke/password",
                      "-e", "SITE_URL=http://127.0.0.1",
                      "-e", "CHECK_PROFILES_FILE=/smoke/check-profiles.yaml"]
            migration = docker("run", "--rm", *common,
                               "-e", "DATABASE_URL=postgres://craftpulse_owner@" + db + ":5432/craftpulse?sslmode=disable",
                               args.image, "/usr/local/bin/api", "migrate", check=False)
            if migration.returncode:
                raise RuntimeError(migration.stdout + migration.stderr)
            expected_image_id = docker("image", "inspect", "--format", "{{.Id}}", args.image).stdout.strip()
            versions = {}
            for service, container in (("api", api), ("worker", worker)):
                command = ("/usr/local/bin/worker",) if service == "worker" else ()
                docker("run", "-d", "--name", container, *common,
                       "-e", "HTTP_ADDR=:8080",
                       "-e", "DATABASE_URL=postgres://craftpulse_app@" + db + ":5432/craftpulse?sslmode=disable",
                       args.image, *command)
                versions[service] = verify_process(db, container, service, expected_image_id, args.sha, expected_schema)
            river_schema = int(docker("exec", db, "psql", "-XAt", "-U", "postgres", "-d", "craftpulse",
                                      "-c", "SELECT max(version) FROM public.river_migration WHERE line = 'main'").stdout)
            result = json.dumps({"image": args.image, "image_id": expected_image_id, "version": versions["api"],
                                 "worker_version": versions["worker"], "river_schema_version": river_schema})
            if args.output:
                args.output.write_text(result + "\n")
            print(result)
    finally:
        docker("rm", "-fv", worker, api, db, check=False)
        docker("network", "rm", prefix, check=False)


if __name__ == "__main__":
    main()
