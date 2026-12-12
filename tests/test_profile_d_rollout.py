
import base64
from datetime import datetime
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


PROFILE = Path(__file__).resolve().parents[1] / "deploy/profile-d"
sys.path.insert(0, str(PROFILE))
try:
    import rollout
    import rollout_host
    from prepare import generated_values
finally:
    sys.path.remove(str(PROFILE))


FIRST, SECOND, BROKEN = "a" * 40, "b" * 40, "c" * 40
OPENSSL = os.environ.get("CRAFTPULSE_TEST_OPENSSL") or shutil.which("openssl")
NEW_ADAPTERS = ("github", "jenkins", "sonarqube", "confluencecloud", "git")


def stand_settings():
    return json.loads((PROFILE / "rollout.example.json").read_bytes())


def manifest(sha, schema, adapter=False, adapter_name="git"):
    names = ["craftpulse-server", "craftpulse-frontend"]
    if adapter:
        names.append(rollout.ADAPTER + adapter_name)
    return {
        "schema_version": 1,
        "commit_sha": sha,
        "images": {name: f"ghcr.io/avtobot22/{name}@sha256:{sha[0] * 64}" for name in names},
        "core_schema_version": schema,
        "adapter_schema_versions": {rollout.ADAPTER + adapter_name: 3} if adapter else {},
        "adapter_contract_version": "1" if adapter else None,
    }


def request(sha, schema):
    raw = {**generated_values(), "oidc_client_secrets": {"stand": "TEST-OIDC-SECRET"}}
    release = manifest(sha, schema)
    adapters, files = rollout.process_files(raw, release, "openssl")
    return {"action": "deploy", "sha": sha, "adapters": adapters, "files": files, "manifest": release}


class SimulatedStand(rollout_host.Stand):
    def __init__(self, root):
        super().__init__(root)
        self.version = 0
        self.events = []
        self.running = None

    def prepare(self, release, files):
        self.events.append(("files", release["commit_sha"]))
        self.assert_private(files)

    @staticmethod
    def assert_private(files):
        if any("age" in name or "ca-key" in name for name in files):
            raise AssertionError("operator's keys crossed SSH")

    def fetch(self, release):
        self.events.append(("pull", release["commit_sha"]))

    def schema(self, release, database):
        return self.version

    def compose(self, release, label, *args, **kwargs):
        self.events.append((label, args))
        if label == "migrate craftpulse":
            self.version = max(self.version, release["core_schema_version"])

    def backup(self, release, database):
        self.events.append(("backup", self.version))

    def switch(self, release, previous, *interrupted):
        self.running = release["commit_sha"]
        self.events.append(("running", self.running))
        return {"api": {"image": release["images"]["craftpulse-server"], "schema_version": self.version}}

    def check_installation(self, release):
        self.events.append(("check", release["commit_sha"]))
        if release["commit_sha"] == BROKEN:
            raise rollout.RolloutError("installation check failed")


class RolloutTest(unittest.TestCase):
    def test_operator_smtp_merges_github_and_scopes_runtime_password(self):
        smtp = {"SMTP_FROM": "sender@example.test", "SMTP_USERNAME": "test", "SMTP_HOST": "connect.smtp.bz",
                "SMTP_PORT": "465", "SMTP_TLS_MODE": "implicit"}
        settings = {"account_smtp_file": "/private/operator-smtp", "account_login": {"GITHUB_OAUTH_CLIENT_ID": "id"}}
        files = {}
        with patch.object(rollout_host, "read_operator_smtp",
                          return_value={"account_login": smtp, "smtp_password": "example-password"}):
            rollout_host.apply_operator_smtp(settings, files)
        self.assertEqual(settings["account_login"], {"GITHUB_OAUTH_CLIENT_ID": "id", **smtp})
        self.assertNotIn("example-password", json.dumps(settings))
        self.assertEqual(files["smtp-password"], (65532, b"example-password\n"))
        with self.assertRaisesRegex(rollout.RolloutError, "one source"):
            rollout_host.apply_operator_smtp(settings, files)

    def test_operator_smtp_requires_private_regular_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            missing = directory / "missing"
            with self.assertRaisesRegex(rollout.RolloutError, "cannot read"):
                rollout_host.read_operator_smtp(str(missing))
            path = directory / "smtp"
            path.write_text("{}")
            path.chmod(0o644)
            with self.assertRaisesRegex(rollout.RolloutError, "root-only"):
                rollout_host.read_operator_smtp(str(path))
            link = directory / "link"
            link.symlink_to(path)
            with self.assertRaisesRegex(rollout.RolloutError, "cannot read"):
                rollout_host.read_operator_smtp(str(link))

    def test_global_login_mounts_secrets_only_in_api(self):
        settings = stand_settings()
        release = manifest(FIRST, 76)
        settings["account_login"] = {
            "GITHUB_OAUTH_CLIENT_ID": "public-client", "SMTP_HOST": "smtp.example.test",
            "SMTP_FROM": "login@example.test", "SMTP_USERNAME": "smtp-user",
        }
        raw = {**generated_values(), "oidc_client_secrets": {"stand": "example-oidc"},
               "github_oauth_client_secret": "fixture-oauth", "smtp_password": "fixture-smtp"}
        adapters, encoded = rollout.process_files(raw, release, "openssl")
        decoded = rollout_host.decode_files(encoded, adapters)
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            for filename, value in (("github-oauth-client-secret", b"fixture-oauth"), ("smtp-password", b"fixture-smtp")):
                uid, content = decoded[filename]
                self.assertEqual((uid, content), (65532, value + b"\n"))
                (directory / filename).write_bytes(content)
            services = rollout_host.overrides(settings, adapters, release, directory)["services"]
            api = services["api"]
            for field, filename in (("GITHUB_OAUTH_CLIENT_SECRET_FILE", "github-oauth-client-secret"),
                                    ("SMTP_PASSWORD_FILE", "smtp-password")):
                self.assertEqual(api["environment"][field], "/run/secrets/" + filename)
                self.assertIn(f"{directory / filename}:/run/secrets/{filename}:ro", api["volumes"])
                for name, service in services.items():
                    if name != "api":
                        self.assertNotIn(filename, json.dumps(service))
            self.assertNotIn("fixture-", json.dumps(services))
            (directory / "smtp-password").unlink()
            with self.assertRaisesRegex(rollout.RolloutError, "SMTP_USERNAME"):
                rollout_host.overrides(settings, adapters, release, directory)

    def test_global_login_rejects_plaintext_secret_in_rollout_json(self):
        settings = stand_settings()
        settings["account_login"] = {"SMTP_PASSWORD": "private-fixture"}
        with self.assertRaisesRegex(rollout.RolloutError, "^invalid account_login settings$"):
            rollout_host.overrides(settings, [], manifest(FIRST, 76), "/not-used")

    def test_cloud_socket_only_reaches_worker(self):
        settings = stand_settings()
        release = manifest(FIRST, 119, adapter=True, adapter_name="github")
        with tempfile.TemporaryDirectory() as tmp, socket.socket(socket.AF_UNIX) as daemon:
            path = str(Path(tmp) / "cloud.sock")
            settings["cloud_docker_socket"] = path
            with self.assertRaisesRegex(rollout.RolloutError, "cloud_docker_socket"):
                rollout_host.overrides(settings, ["github"], release, tmp)
            daemon.bind(path)
            services = rollout_host.overrides(settings, ["github"], release, tmp)["services"]
            self.assertIn("CRAFTPULSE_CLOUD_SOCKET", services["worker"]["environment"])
            self.assertIn(path + ":/run/craftpulse/cloud.sock", services["worker"]["volumes"])
            for name, service in services.items():
                if name != "worker":
                    self.assertNotIn("cloud.sock", json.dumps(service))
            self.assertIn("codeload.github.com", services["adapter-github"]["environment"]["SOURCE_ALLOWED_HOSTS"])

    def test_edge_dns_is_scoped_to_the_configured_process(self):
        settings = stand_settings()
        settings["edge_dns"] = {"api": {"gitlab.example.test": "172.20.20.50"}}
        services = rollout_host.overrides(settings, [], manifest(FIRST, 1, adapter=False), "/run/test")["services"]
        self.assertEqual(services["api"]["extra_hosts"], {"gitlab.example.test": "172.20.20.50"})
        self.assertNotIn("extra_hosts", services["worker"])

    def test_install_failure_surfaces_only_check_and_reason(self):
        event = {"message": "installation check", "outcome": "failed", "check": "identity_provider",
                 "reason": "certificate", "detail": "private context must stay in the application log"}
        process = subprocess.CompletedProcess(args=[], returncode=1, stdout=json.dumps(event).encode(), stderr=b"")
        with patch.object(subprocess, "run", return_value=process), self.assertRaises(rollout.RolloutError) as error:
            rollout.run("installation check", ["api", "install"])
        self.assertEqual(str(error.exception), "installation check failed (exit 1): identity_provider=certificate")

    def test_ac01_install_example_matches_two_oidc_secret_files(self):
        settings = json.loads((PROFILE / "rollout.example.json").read_text(encoding="utf-8"))
        for org, subject in (("A", "17"), ("B", "24")):
            settings["install"][f"ORG_ORG_{org}_OIDC_CLIENT_ID"] = f"client-{org.lower()}"
            settings["install"][f"ORG_ORG_{org}_ADMIN_SUBJECT"] = subject
        bundle = {**generated_values(), "oidc_client_secrets": {"org-a": "TEST-SECRET-A", "org-b": "TEST-SECRET-B"}}

        adapters, encoded = rollout.process_files(bundle, manifest(FIRST, 1), "openssl")
        files = rollout_host.decode_files(encoded, adapters)
        config = rollout_host.install_config(settings, files)

        self.assertEqual(config["INSTALL_ORGANIZATIONS"], "org-a,org-b")
        self.assertEqual(files["oidc/org-a"], (65532, b"TEST-SECRET-A\n"))
        self.assertEqual(files["oidc/org-b"], (65532, b"TEST-SECRET-B\n"))
        self.assertEqual(config, settings["install"])
        self.assertEqual(config["ORG_ORG_A_OIDC_ISSUER"], "https://gitlab.defects.team")
        self.assertEqual(config["ORG_ORG_B_OIDC_ISSUER"], "https://gitlab.defects.team")

    def test_manifest_rejects_a_tag_and_other_release(self):
        data = manifest(FIRST, 1, adapter=True)
        self.assertEqual(rollout.validate_manifest(data, FIRST), data)
        with self.assertRaisesRegex(rollout.RolloutError, "requested release"):
            rollout.validate_manifest(data, SECOND)
        data["images"]["craftpulse-server"] = "ghcr.io/avtobot22/craftpulse-server:latest"
        with self.assertRaisesRegex(rollout.RolloutError, "invalid image digest"):
            rollout.validate_manifest(data, FIRST)

    def test_deploy_migration_failed_gate_and_manual_rollback(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stand = SimulatedStand(root)
            stand.apply(request(FIRST, 1))
            stand.apply(request(SECOND, 2))
            events = stand.events
            migrations = [(i, event) for i, event in enumerate(events) if event[0] == "migrate craftpulse"]
            self.assertEqual(len(migrations), 2)
            for previous_schema, (index, (_, args)) in enumerate(migrations):
                self.assertEqual(events[index - 1], ("backup", previous_schema))
                self.assertEqual(args, ("run", "--rm", "--no-deps", "-T", "migrate"))

            with self.assertRaisesRegex(rollout.RolloutError, "installation check failed"):
                stand.apply(request(BROKEN, 3))
            self.assertEqual((stand.running, stand.version), (SECOND, 3))
            self.assertIsNone(stand.state["pending"])
            stand.apply({"action": "rollback", "sha": FIRST})
            self.assertEqual((stand.running, stand.version), (FIRST, 3))
            self.assertEqual(sum(e[0] == "migrate craftpulse" for e in stand.events), 3)
            journal = (root / "journal.jsonl").read_text(encoding="utf-8")
            self.assertNotIn("TEST-OIDC-SECRET", journal)
            events = [json.loads(line) for line in journal.splitlines()]
            self.assertEqual([(e["sha"], e["outcome"], e["rollback"]) for e in events[-4:]], [
                (BROKEN, "failed", False), (SECOND, "passed", True), (FIRST, "started", True), (FIRST, "passed", True),
            ])
            self.assertEqual(events[-1]["images"], manifest(FIRST, 1)["images"])
            for event in events[-3], events[-1]:
                self.assertEqual(event["runtime"]["api"], {
                    "image": event["images"]["craftpulse-server"], "schema_version": 3,
                })

    def test_backups_cover_river_migration_when_goose_is_current(self):
        with tempfile.TemporaryDirectory() as directory:
            stand = SimulatedStand(Path(directory))
            stand.apply(request(FIRST, 1))
            stand.events.clear()
            stand.apply(request(SECOND, 1))
            index = next(i for i, event in enumerate(stand.events) if event[0] == "migrate craftpulse")
            self.assertEqual(stand.events[index - 1], ("backup", 1))
            self.assertIn("victorialogs", stand.events[index - 2][1])
            stand.events.clear()
            with patch.object(stand, "backup", side_effect=rollout.RolloutError("backup failed")):
                with self.assertRaisesRegex(rollout.RolloutError, "backup failed"):
                    stand.apply(request(BROKEN, 1))
            self.assertNotIn("migrate craftpulse", [event[0] for event in stand.events])
            self.assertEqual(stand.running, SECOND)

    def test_verify_image_uses_digest_of_running_image(self):
        with tempfile.TemporaryDirectory() as directory:
            stand = rollout_host.Stand(Path(directory))
            expected = manifest(FIRST, 1)["images"]["craftpulse-server"]
            image_id = "sha256:" + "d" * 64
            with patch.object(rollout_host, "run", side_effect=[image_id.encode(), json.dumps([expected]).encode()]) as run:
                self.assertEqual(stand.verify_image("container-id", "worker", expected), expected)
                self.assertEqual(run.call_args_list[0].args[1][-1], "container-id")
                self.assertEqual(run.call_args_list[1].args[1][-1], image_id)
            for digests in (None, [manifest(SECOND, 1)["images"]["craftpulse-server"]]):
                with patch.object(rollout_host, "run", side_effect=[image_id.encode(), json.dumps(digests).encode()]):
                    with self.assertRaisesRegex(rollout.RolloutError, "worker is running an image other than"):
                        stand.verify_image("container-id", "worker", expected)

    def test_verify_reports_failed_readiness_without_accepting_runtime(self):
        with tempfile.TemporaryDirectory() as directory:
            stand = rollout_host.Stand(Path(directory))
            version = json.dumps({"commit_sha": FIRST, "schema_version": 2}).encode()
            probe_error = rollout.RolloutError("/readyz returned HTTP 503")
            with patch.object(stand, "container", return_value="container-id"), \
                 patch.object(stand, "address", return_value="127.0.0.1"), \
                 patch.object(stand, "verify_image") as verify_image, \
                 patch.object(rollout_host, "probe_http", side_effect=[version, probe_error]), \
                 patch.object(rollout_host.time, "monotonic", side_effect=[0, 1, rollout_host.PROBE_TIMEOUT]), \
                 patch.object(rollout_host.time, "sleep"):
                with self.assertRaisesRegex(rollout.RolloutError, "worker.* /readyz returned HTTP 503"):
                    stand.verify(manifest(FIRST, 1), "worker")
            verify_image.assert_not_called()

    def test_readiness_failure_restores_previous_images_without_migrating_again(self):
        with tempfile.TemporaryDirectory() as directory:
            stand = SimulatedStand(Path(directory))
            stand.apply(request(FIRST, 1))
            switch = stand.switch

            def fail_readiness(release, previous):
                runtime = switch(release, previous)
                if release["commit_sha"] == SECOND:
                    raise rollout.RolloutError("api did not pass release version and readiness checks")
                return runtime

            with patch.object(stand, "switch", side_effect=fail_readiness):
                with self.assertRaisesRegex(rollout.RolloutError, "readiness checks"):
                    stand.apply(request(SECOND, 2))
            self.assertEqual((stand.running, stand.version), (FIRST, 2))
            self.assertEqual(sum(e[0] == "migrate craftpulse" for e in stand.events), 2)
            self.assertNotIn(("check", SECOND), stand.events)

    def test_failed_automatic_rollback_keeps_pending_and_both_failure_reasons(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stand = SimulatedStand(root)
            stand.apply(request(FIRST, 1))
            with patch.object(stand, "switch", side_effect=[
                rollout.RolloutError("worker schema unavailable"),
                rollout.RolloutError("api readiness HTTP 503"),
            ]):
                with self.assertRaisesRegex(rollout.RolloutError, "pending release retained"):
                    stand.apply(request(SECOND, 2))

            restarted = SimulatedStand(root)
            self.assertEqual(restarted.state["pending"]["commit_sha"], SECOND)
            events = [json.loads(line) for line in (root / "journal.jsonl").read_text().splitlines()]
            self.assertEqual([(event["action"], event["reason"]) for event in events[-2:]], [
                ("deploy", "worker schema unavailable"), ("automatic-rollback", "api readiness HTTP 503"),
            ])
            with patch.object(restarted, "switch", side_effect=rollout.RolloutError("api readiness HTTP 503")), \
                 patch.object(restarted, "fetch") as fetch:
                with self.assertRaisesRegex(rollout.RolloutError, "pending release retained"):
                    restarted.apply(request(BROKEN, 3))
                fetch.assert_not_called()
            restarted.recover()
            self.assertIsNone(restarted.state["pending"])
            self.assertEqual(restarted.running, FIRST)

    def test_recovers_interrupted_switch_from_state(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stand = SimulatedStand(root)
            stand.apply(request(FIRST, 1))
            stand.state["pending"] = {**manifest(SECOND, 2), "adapters": []}
            stand.save()
            restarted = SimulatedStand(root)
            restarted.recover()
            self.assertEqual(restarted.running, FIRST)
            self.assertIsNone(restarted.state["pending"])

    def test_worker_api_and_adapters_switch_in_order(self):
        with tempfile.TemporaryDirectory() as directory:
            stand = rollout_host.Stand(Path(directory))
            release = {**manifest(FIRST, 1, adapter=True), "adapters": ["git"], "snapshot": FIRST}
            calls = []
            with patch.object(stand, "compose", side_effect=lambda _, label, *args, **kw: calls.append((label, args))), \
                 patch.object(stand, "container", return_value="nginx-id"), \
                 patch.object(stand, "verify_image", side_effect=lambda _, service, image: calls.append(("verify image", service)) or image), \
                 patch.object(stand, "verify", side_effect=lambda _, service: calls.append(("verify", service))):
                runtime = stand.switch(release, None)
            self.assertEqual(runtime["nginx"]["image"], release["images"]["craftpulse-frontend"])
            self.assertEqual([label for label, _ in calls], [
                "restart worker", "restart api", "restart adapter-git", "verify", "start frontend",
                "verify image", "verify", "verify", "apply observability configuration",
            ])
            for _, args in calls[:3]:
                self.assertIn("--no-deps", args)
            self.assertEqual([args for label, args in calls if label == "verify"], ["adapter-git", "worker", "api"])
            self.assertEqual(calls[-1][1], ("up", "-d", "--no-deps", "--wait", "--wait-timeout", "180",
                                            "victoriametrics", "victorialogs", "grafana", "cadvisor"))

    def test_switch_reconciles_adapters_from_interrupted_release(self):
        with tempfile.TemporaryDirectory() as directory:
            stand = rollout_host.Stand(Path(directory))
            current = {**manifest(FIRST, 1), "adapters": ["git"], "snapshot": FIRST}
            pending = {**manifest(SECOND, 1), "adapters": ["git", "jiracloud"], "snapshot": SECOND}
            release = {**current, "snapshot": "replacement"}
            with patch.object(stand, "compose") as compose, \
                 patch.object(stand, "verify"), patch.object(stand, "container"), \
                 patch.object(stand, "verify_image"), \
                 patch.object(stand, "adapter_changed", return_value=False):
                stand.switch(release, current, pending)

            calls = [entry.args for entry in compose.call_args_list]
            self.assertIn((release, "restart adapter-git", "up", "-d", "--no-deps", "--pull", "never",
                           "--force-recreate", "adapter-git"), calls)
            self.assertIn((pending, "stop removed adapter-jiracloud", "stop", "adapter-jiracloud"), calls)

    def test_source_network_policy_reaches_core_and_adapters(self):
        settings = stand_settings()
        settings["source_private_networks"] = "10.0.0.0/24"
        for adapters in ([], ["git"]):
            with self.subTest(adapters=adapters):
                release = manifest(FIRST, 1, adapter=bool(adapters))
                services = rollout_host.overrides(settings, adapters, release, "/tmp/secrets")["services"]
                for service in ("api", "worker", *(f"adapter-{name}" for name in adapters)):
                    env = services[service]["environment"]
                    self.assertEqual(env["INSTALLATION_NETWORKS"], settings["installation_networks"])
                    self.assertEqual(env["SOURCE_PRIVATE_NETWORKS"],
                                     "" if service == "adapter-git" else settings["source_private_networks"])

    def test_renewed_tls_files_trigger_adapter_restart_for_same_release(self):
        with tempfile.TemporaryDirectory() as directory:
            stand = rollout_host.Stand(Path(directory))
            release = {**manifest(FIRST, 1, adapter=True), "adapters": ["git"]}
            previous = {**release, "snapshot": "previous"}
            candidate = {**release, "snapshot": "candidate"}
            for snapshot in (previous, candidate):
                secrets = stand.path(snapshot) / "secrets"
                adapter = secrets / "adapters/git"
                adapter.mkdir(parents=True)
                (secrets / "adapter-ca.pem").write_bytes(b"same CA")
                for filename in rollout.ADAPTER_FILES:
                    (adapter / filename).write_bytes(filename.encode())

            with patch.object(stand, "compose", return_value=b"running-container"):
                self.assertFalse(stand.adapter_changed(candidate, previous, "git"))
                for filename in ("tls-cert.pem", "tls-key.pem"):
                    with self.subTest(filename=filename):
                        credential = stand.path(candidate) / "secrets/adapters/git" / filename
                        credential.write_bytes(b"renewed")
                        self.assertTrue(stand.adapter_changed(candidate, previous, "git"))
                        credential.write_bytes(filename.encode())
                retired = stand.path(previous) / "secrets/adapters/git" / rollout.PREVIOUS_SERVICE_KEY
                retired.write_bytes(b"old-key")
                self.assertTrue(stand.adapter_changed(candidate, previous, "git"))

    def test_adapter_resources_follow_profile_budget(self):
        release = manifest(FIRST, 1, adapter=True)
        release["images"]["craftpulse-adapter-gitlab"] = release["images"]["craftpulse-adapter-git"]
        config = rollout_host.overrides(stand_settings(), ["git", "gitlab"], release, "/run/test")
        services = config["services"]
        self.assertEqual((services["adapter-git"]["mem_limit"], services["adapter-git"]["cpus"]), ("256m", 1.0))
        self.assertEqual(services["adapter-gitlab"]["mem_limit"], "48m")
        self.assertEqual(services["adapter-gitlab"]["cpus"], "${CONTAINER_CPUS:-4}")

    def test_mvp09_adapters_render_runtime_migrations_and_core_services(self):
        settings = stand_settings()
        release = manifest(FIRST, 1)
        for name in settings["required_adapters"]:
            release["images"].update(manifest(FIRST, 1, adapter=True, adapter_name=name)["images"])
        services = rollout_host.overrides(settings, settings["required_adapters"], release, "/run/test/secrets")["services"]
        scrape = (PROFILE / "observability/scrape.yaml").read_text(encoding="utf-8")
        for name in NEW_ADAPTERS:
            with self.subTest(adapter=name):
                service = f"adapter-{name}"
                adapter, migration = services[service], services[service + "-migrate"]
                self.assertIn(name, settings["required_adapters"])
                self.assertEqual(adapter["image"], release["images"][f"craftpulse-{service}"])
                self.assertEqual(adapter["image"], migration["image"])
                env = adapter["environment"]
                self.assertEqual(env["SOURCE_ALLOWED_HOSTS"], ",".join(settings["adapter_source_hosts"][name]))
                self.assertEqual(env["INSTALLATION_NETWORKS"], settings["installation_networks"])
                self.assertEqual(adapter["environment"]["ADAPTER_METRICS_ADDR"], ":9090")
                self.assertEqual(adapter["environment"]["GOMEMLIMIT"], "96MiB" if name == "git" else "36MiB")
                self.assertEqual(adapter["mem_limit"], "256m" if name == "git" else "48m")
                self.assertEqual(adapter["healthcheck"]["test"], ["CMD", "/usr/local/bin/adapter", "healthcheck"])
                self.assertEqual(adapter["restart"], "unless-stopped")
                self.assertNotIn("ports", adapter)
                self.assertIn(f"- {service}\n", scrape)
                self.assertEqual(migration["command"], ["migrate"])
                self.assertIn(f"/adapter_{name}?", adapter["environment"]["DATABASE_URL"])
                self.assertIn(f"adapter_{name}_owner@", migration["environment"]["DATABASE_URL"])
                for mode, password in ((adapter, "app-password"), (migration, "owner-password")):
                    self.assertIn(f"/run/test/secrets/adapters/{name}/{password}:/run/secrets/db-password:ro",
                                  mode["volumes"])
                provider = "confluence_cloud" if name == "confluencecloud" else name
                for core in ("api", "worker"):
                    self.assertIn(f"{provider}=https://{service}:8443",
                                  services[core]["environment"]["BUILTIN_ADAPTERS"].split(","))
                    self.assertIn(f"/run/test/secrets/adapters/{name}/service-key:/run/secrets/adapter-keys/{provider}:ro",
                                  services[core]["volumes"])
        git = services["adapter-git"]
        self.assertEqual(git["entrypoint"], ["/bin/sh", "/etc/craftpulse/git-network.sh"])
        self.assertEqual(git["security_opt"], ["no-new-privileges:true"])
        self.assertEqual(git["cap_drop"], ["ALL"])
        self.assertEqual(git["environment"]["GIT_CACHE_MAX_BYTES"], "2147483648")
        self.assertIn({
            "type": "bind", "source": settings["git_cache_path"], "target": "/var/cache/craftpulse-git",
            "bind": {"create_host_path": False},
        }, git["volumes"])
        self.assertNotIn("entrypoint", services["adapter-git-migrate"])

    def test_confluence_cloud_with_a_configured_host_uses_the_stand_network_policy(self):
        settings = stand_settings()
        settings["adapter_source_hosts"]["confluencecloud"] = ["wiki.example.test"]
        release = manifest(FIRST, 1, adapter=True, adapter_name="confluencecloud")
        services = rollout_host.overrides(settings, ["confluencecloud"], release, "/run/test")["services"]
        env = services["adapter-confluencecloud"]["environment"]
        self.assertEqual(env["SOURCE_ALLOWED_HOSTS"], "wiki.example.test")
        self.assertEqual(env["INSTALLATION_NETWORKS"], settings["installation_networks"])

    def test_rollout_requires_exact_source_hosts(self):
        settings = stand_settings()
        release = manifest(FIRST, 1, adapter=True, adapter_name="confluencecloud")
        for hosts in (None, ["*.example.test"], ["https://wiki.example.test"], ["127.0.0.1"]):
            with self.subTest(hosts=hosts), self.assertRaisesRegex(rollout.RolloutError, "adapter_source_hosts.confluencecloud"):
                settings["adapter_source_hosts"]["confluencecloud"] = hosts
                rollout_host.overrides(settings, ["confluencecloud"], release, "/run/test")
        del settings["adapter_source_hosts"]["confluencecloud"]
        with self.assertRaisesRegex(rollout.RolloutError, "adapter_source_hosts.confluencecloud"):
            rollout_host.overrides(settings, ["confluencecloud"], release, "/run/test")
        settings["adapter_source_hosts"]["jenkins"] = []
        release = manifest(FIRST, 1, adapter=True, adapter_name="jenkins")
        with self.assertRaisesRegex(rollout.RolloutError, "adapter_source_hosts.jenkins"):
            rollout_host.overrides(settings, ["jenkins"], release, "/run/test")

    def test_git_cache_must_be_a_separate_bounded_filesystem(self):
        with patch.object(os.path, "ismount", return_value=False):
            with self.assertRaisesRegex(rollout.RolloutError, "mount the dedicated Git cache"):
                rollout_host.check_git_cache("/cache")
        with patch.object(os.path, "ismount", return_value=True), patch.object(os, "statvfs") as stat:
            stat.return_value.f_frsize = 4096
            stat.return_value.f_blocks = 524288
            rollout_host.check_git_cache("/cache")
            stat.return_value.f_blocks += 1
            with self.assertRaisesRegex(rollout.RolloutError, "exceeds 2 GiB"):
                rollout_host.check_git_cache("/cache")

    def test_git_network_rules_are_required_before_start(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name, body in {
                "getent": "echo '172.20.0.42 postgres'",
                "nft": 'cat > "$RULES"; exit "$NFT_STATUS"',
                "su-exec": 'echo "$*"',
            }.items():
                command = root / name
                command.write_text("#!/bin/sh\n" + body + "\n", encoding="ascii")
                command.chmod(0o700)
            env = {**os.environ, "PATH": f"{root}:{os.environ['PATH']}", "RULES": str(root / "rules"),
                   "GIT_INSTALLATION_IPV4_NETWORKS": "172.31.84.0/27"}
            for status in (1, 0):
                result = subprocess.run(["sh", str(PROFILE / "git-network.sh")],
                                        env={**env, "NFT_STATUS": str(status)}, capture_output=True, text=True,
                                        check=False)
                self.assertEqual(result.returncode, status)
                self.assertEqual(result.stdout, "" if status else "65532:65532 /usr/local/bin/adapter\n")
            rules = (root / "rules").read_text(encoding="ascii")
            self.assertIn("policy drop", rules)
            allow_db = rules.index("ip daddr 172.20.0.42 tcp dport 5432 accept")
            deny_installation = rules.index("ip daddr { 172.31.84.0/27 } drop")
            allow_public = rules.index("meta nfproto ipv4 tcp dport { 22, 443 } accept")
            self.assertLess(allow_db, deny_installation)
            self.assertLess(deny_installation, allow_public)

    def test_jira_cloud_compose_uses_release_and_disjoint_runtime_and_migration_credentials(self):
        settings = {
            "tls_dir": "/etc/craftpulse/tls",
            "source_private_networks": "10.0.0.0/24",
            "adapter_master_key_versions": {"jiracloud": 2},
        }
        release = manifest(FIRST, 1, adapter=True, adapter_name="jiracloud")
        services = rollout_host.overrides(settings, ["jiracloud"], release, "/run/test")["services"]
        adapter = services["adapter-jiracloud"]
        migration = services["adapter-jiracloud-migrate"]
        self.assertEqual(adapter["image"], release["images"]["craftpulse-adapter-jiracloud"])
        self.assertEqual(migration["image"], adapter["image"])
        self.assertEqual((adapter["mem_limit"], adapter["memswap_limit"]), ("48m", "48m"))
        self.assertEqual(adapter["environment"]["GOMEMLIMIT"], "36MiB")
        self.assertEqual(adapter["environment"]["SOURCE_PRIVATE_NETWORKS"], "")
        self.assertEqual(adapter["environment"]["ADAPTER_METRICS_ADDR"], ":9090")
        self.assertEqual(adapter["restart"], "unless-stopped")
        self.assertEqual(adapter["healthcheck"]["test"], ["CMD", "/usr/local/bin/adapter", "healthcheck"])
        self.assertNotIn("ports", adapter)
        self.assertEqual(migration["command"], ["migrate"])
        self.assertEqual(migration["networks"], ["data"])
        for service, user, password in ((adapter, "adapter_jiracloud", "app-password"),
                                         (migration, "adapter_jiracloud_owner", "owner-password")):
            self.assertEqual(service["environment"]["DATABASE_URL"],
                             f"postgres://{user}@postgres:5432/adapter_jiracloud?sslmode=disable")
            self.assertEqual(service["environment"]["ADAPTER_MASTER_KEY_VERSION"], "2")
            self.assertIn(f"/run/test/adapters/jiracloud/{password}:/run/secrets/db-password:ro", service["volumes"])
        for name in ("api", "worker"):
            self.assertEqual(services[name]["environment"]["BUILTIN_ADAPTERS"], "jira_cloud=https://adapter-jiracloud:8443")
            self.assertEqual(services[name]["environment"]["ADAPTER_CA_FILE"], "/run/secrets/adapter-ca.pem")
            self.assertIn("/run/test/adapters/jiracloud/service-key:/run/secrets/adapter-keys/jira_cloud:ro",
                          services[name]["volumes"])

    def test_gitlab_compose_uses_required_release_and_tls_endpoints(self):
        settings = json.loads((PROFILE / "rollout.example.json").read_bytes())
        self.assertIn("gitlab", settings["required_adapters"])
        release = manifest(FIRST, 1, adapter=True, adapter_name="gitlab")
        services = rollout_host.overrides(settings, ["gitlab"], release, "/run/test")["services"]
        adapter = services["adapter-gitlab"]
        migration = services["adapter-gitlab-migrate"]
        self.assertEqual(adapter["image"], release["images"]["craftpulse-adapter-gitlab"])
        self.assertEqual(migration["image"], adapter["image"])
        self.assertEqual((adapter["mem_limit"], adapter["memswap_limit"]), ("48m", "48m"))
        self.assertEqual(adapter["restart"], "unless-stopped")
        self.assertEqual(adapter["healthcheck"]["test"], ["CMD", "/usr/local/bin/adapter", "healthcheck"])
        self.assertNotIn("ports", adapter)
        self.assertEqual(adapter["networks"], ["data", "edge"])
        env = adapter["environment"]
        self.assertEqual(env["ADAPTER_METRICS_ADDR"], ":9090")
        self.assertEqual(env["GOMEMLIMIT"], "36MiB")
        self.assertEqual(env["SOURCE_PRIVATE_NETWORKS"], "")
        self.assertEqual(env["INSTALLATION_NETWORKS"], "172.31.84.0/27")
        self.assertEqual(env["DATABASE_URL"], "postgres://adapter_gitlab@postgres:5432/adapter_gitlab?sslmode=disable")
        self.assertEqual(migration["command"], ["migrate"])
        self.assertEqual(migration["networks"], ["data"])
        self.assertEqual(migration["environment"]["DATABASE_URL"],
                         "postgres://adapter_gitlab_owner@postgres:5432/adapter_gitlab?sslmode=disable")
        for service, password in ((adapter, "app-password"), (migration, "owner-password")):
            self.assertIn(f"/run/test/adapters/gitlab/{password}:/run/secrets/db-password:ro", service["volumes"])
        for service in ("api", "worker"):
            self.assertEqual(services[service]["environment"]["BUILTIN_ADAPTERS"], "gitlab=https://adapter-gitlab:8443")
            self.assertIn("/run/test/adapters/gitlab/service-key:/run/secrets/adapter-keys/gitlab:ro",
                          services[service]["volumes"])

    def test_required_jira_cloud_cannot_be_omitted_from_bundle(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / "config"
            config.mkdir()
            (config / "rollout.json").write_text('{"required_adapters": ["jiracloud"]}')
            stand = rollout_host.Stand(root, config)
            release = {**manifest(FIRST, 1, adapter=True, adapter_name="jiracloud"),
                       "adapters": [], "snapshot": FIRST}
            with self.assertRaisesRegex(rollout.RolloutError, "missing from the release or SOPS bundle"):
                stand.prepare(release, {})

    def test_rollout_can_adopt_existing_stand_data_volumes(self):
        settings = {"tls_dir": "/etc/craftpulse/tls"}
        release = manifest(FIRST, 1)
        self.assertNotIn("volumes", rollout_host.overrides(settings, [], release, "/run/test"))
        settings["stand_data_volumes"] = {"postgres": "craftpulse-product_database",
                                         "objects": "craftpulse-product_object-store"}
        config = rollout_host.overrides(settings, [], release, "/run/test")
        self.assertEqual(config["volumes"], {
            "postgres": {"name": "craftpulse-product_database", "external": True},
            "objects": {"name": "craftpulse-product_object-store", "external": True},
        })
        settings["stand_data_volumes"]["objects"] = "craftpulse-product_database"
        with self.assertRaisesRegex(rollout.RolloutError, "distinct existing"):
            rollout_host.overrides(settings, [], release, "/run/test")

    def test_rollout_snapshots_collection_provisioning(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / "config"
            (config / "observability").mkdir(parents=True)
            for name in (name for files in rollout_host.OBSERVABILITY_CONFIG.values() for name in files):
                shutil.copyfile(PROFILE / "observability" / name, config / "observability" / name)
            settings = json.loads((PROFILE / "rollout.example.json").read_bytes())
            settings = {
                **settings, "required_adapters": [], "tls_dir": str(root),
                "check_profiles": str(PROFILE / "check-profiles.local.yaml"),
                "backup_recipient": "age1test",
                "stand_data_volumes": {"postgres": "existing-db", "objects": "existing-store"},
            }
            (config / "rollout.json").write_text(json.dumps(settings))
            for name in ("tls-cert.pem", "tls-key.pem"):
                (root / name).touch()
            stand = rollout_host.Stand(root, config)
            release = {**manifest(FIRST, 1), "adapters": [], "snapshot": FIRST}
            orgs = settings["install"]["INSTALL_ORGANIZATIONS"].split(",")
            bundle = {
                **generated_values(),
                "oidc_client_secrets": dict.fromkeys(orgs, "TEST-OIDC-SECRET"),
            }
            adapters, encoded = rollout.process_files(bundle, release, "openssl")
            files = rollout_host.decode_files(encoded, adapters)

            def render(label, args):
                if label == "check existing stand data volume":
                    return b""
                override = json.loads(Path(args[args.index("--profile") - 1]).read_bytes())
                return json.dumps({**override, "name": "craftpulse-profile-d"}).encode()

            with patch.object(rollout_host, "materialize_files"), patch.object(rollout_host, "run", side_effect=render):
                stand.prepare(release, files)

            def legacy_running(label, args):
                if label == "check existing stand data volume":
                    return b"abc123 craftpulse-product\n"
                return render(label, args)

            with patch.object(rollout_host, "materialize_files"), \
                 patch.object(rollout_host, "run", side_effect=legacy_running):
                candidate = {**release, "snapshot": "legacy-running"}
                with self.assertRaisesRegex(rollout.RolloutError, "in use outside the rollout project"):
                    stand.prepare(candidate, files)

            snapshot = stand.path(release)
            services = json.loads((snapshot / "compose.json").read_bytes())["services"]
            for service, name, target in (
                ("victoriametrics", "scrape.yaml", "/etc/victoriametrics/scrape.yaml"),
                ("grafana", "grafana-overview.json", "/etc/grafana/craftpulse-dashboards/overview.json"),
                ("grafana", "grafana-datasources.yaml", "/etc/grafana/provisioning/datasources/craftpulse.yaml"),
                ("grafana", "grafana-dashboards.yaml", "/etc/grafana/provisioning/dashboards/craftpulse.yaml"),
                ("grafana", "grafana-alerts.yaml", "/etc/grafana/provisioning/alerting/craftpulse.yaml"),
                ("grafana", "grafana-collection.json", "/etc/grafana/craftpulse-dashboards/collection.json"),
            ):
                self.assertIn(f"{snapshot / name}:{target}:ro", services[service]["volumes"])
                self.assertEqual((snapshot / name).read_bytes(), (config / "observability" / name).read_bytes())

            with patch.object(os, "fchown"):
                rollout_host.materialize_files(snapshot / "secrets", files)
            stand.state["current"] = release
            settings["stand_data_volumes"]["objects"] = "different-store"
            (config / "rollout.json").write_text(json.dumps(settings))
            candidate = {**manifest(SECOND, 1), "adapters": [], "snapshot": SECOND}
            with patch.object(rollout_host, "materialize_files"), patch.object(rollout_host, "run", side_effect=render):
                with self.assertRaisesRegex(rollout.RolloutError, "volumes differ from the active release"):
                    stand.prepare(candidate, files)

    def test_adapter_db_migrates_before_switch_and_rollback_uses_previous_digest(self):
        for name in ("jiracloud", "gitlab", *NEW_ADAPTERS):
            with self.subTest(adapter=name):
                self.assert_adapter_migrate_and_rollback(name)

    def assert_adapter_migrate_and_rollback(self, name):
        database, service = f"adapter_{name}", f"adapter-{name}"
        image = rollout.ADAPTER + name
        with tempfile.TemporaryDirectory() as directory:
            stand = rollout_host.Stand(Path(directory))
            releases = [{**manifest(sha, 1, adapter=True, adapter_name=name),
                         "adapters": [name], "snapshot": sha} for sha in (FIRST, SECOND)]
            schema = {"craftpulse": 1, database: 0}
            calls = []
            observability = []

            def compose(release, label, *args, **kwargs):
                if label == f"migrate {database}":
                    schema[database] = 3
                if label == "apply observability configuration":
                    observability.append(release["snapshot"])
                if label == f"restart {service}":
                    calls.append(release["images"][image])
                else:
                    calls.append(label)
                return b""

            with patch.object(stand, "compose", side_effect=compose), \
                 patch.object(stand, "schema", side_effect=lambda _, db: schema[db]), \
                 patch.object(stand, "backup"), patch.object(stand, "verify") as verify, \
                 patch.object(stand, "container", return_value="nginx-id"), patch.object(stand, "verify_image"):
                stand.migrate(releases[0])
                self.assertLess(calls.index(f"prepare database for {name}"), calls.index(f"migrate {database}"))
                stand.switch(releases[0], None)
                stand.switch(releases[1], releases[0])
                stand.switch(releases[0], releases[1])
            self.assertEqual([value for value in calls if "@sha256:" in value],
                             [release["images"][image]
                              for release in (releases[0], releases[1], releases[0])])
            self.assertEqual([args[0]["commit_sha"] for args, _ in verify.call_args_list
                              if args[1] == service], [FIRST, SECOND, FIRST])
            self.assertEqual(observability, [FIRST, SECOND, FIRST])

    def test_jira_cloud_rollbacks_reject_old_keys_before_switching(self):
        for rotated in ("master key", "service key", "retired service key"):
            with self.subTest(rotated=rotated), tempfile.TemporaryDirectory() as directory:
                stand = rollout_host.Stand(Path(directory))
                for i, sha in enumerate((FIRST, SECOND)):
                    release = {**manifest(sha, 1, adapter=True, adapter_name="jiracloud"),
                               "adapters": ["jiracloud"], "snapshot": sha}
                    secret_dir = stand.path(release) / "secrets"
                    keys = secret_dir / "adapters/jiracloud"
                    keys.mkdir(parents=True)
                    key_version = 1 + i if rotated == "master key" else 1
                    (keys / "master-key").write_bytes(bytes([key_version] * 32))
                    (keys / "service-key").write_text(sha if rotated == "service key" else "service")
                    if rotated == "retired service key" and sha == FIRST:
                        (keys / rollout.PREVIOUS_SERVICE_KEY).write_bytes(b"retired")
                    settings = {"tls_dir": "/etc/craftpulse/tls",
                                "adapter_master_key_versions": {"jiracloud": key_version}}
                    compose = rollout_host.overrides(settings, release["adapters"], release, secret_dir)
                    rollout_host.write_json(stand.path(release) / "compose.json", compose)
                    stand.state["releases"][sha] = release
                stand.state["current"] = stand.state["releases"][SECOND]
                with patch.object(stand, "switch") as switch:
                    with self.assertRaisesRegex(rollout.RolloutError, rotated):
                        stand.apply({"action": "rollback", "sha": FIRST})
                    switch.assert_not_called()
                    with self.assertRaisesRegex(rollout.RolloutError, rotated):
                        stand.check_rollback_keys(stand.state["releases"][FIRST],
                                                  {"adapters": []}, stand.state["current"])

                    stand.state["current"] = stand.state["releases"][FIRST]
                    stand.state["pending"] = stand.state["releases"][SECOND]
                    stand.save()
                    with self.assertRaisesRegex(rollout.RolloutError, "pending release retained"):
                        stand.recover()
                    switch.assert_not_called()
                    self.assertEqual(stand.state["pending"]["commit_sha"], SECOND)
                    entries = (stand.root / "journal.jsonl").read_text().splitlines()
                    event = json.loads(entries[-1])
                    self.assertEqual((event["action"], event["outcome"]), ("automatic-rollback", "failed"))
                    self.assertIn(rotated, event["reason"])

    def test_explicit_request_replaces_pending_after_jira_service_key_rotation(self):
        for action, target in (("deploy", FIRST), ("rollback", SECOND)):
            with self.subTest(action=action), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                adapter = "jiracloud"
                key_path = f"adapters/{adapter}/service-key"

                def deploy(sha, key):
                    payload = request(sha, 1)
                    payload["manifest"] = manifest(sha, 1, adapter=True, adapter_name=adapter)
                    payload["adapters"] = [adapter]
                    payload["files"]["adapter-ca.pem"] = "Y2E="
                    for filename in rollout.ADAPTER_FILES:
                        value = key if filename == "service-key" else filename.encode()
                        payload["files"][f"adapters/{adapter}/{filename}"] = base64.b64encode(value).decode()
                    return payload

                def prepare(release, files):
                    snapshot = stand.path(release)
                    secrets = snapshot / "secrets"
                    rollout_host.materialize_files(secrets, files)
                    compose = rollout_host.overrides({"tls_dir": "/etc/craftpulse/tls"},
                                                     release["adapters"], release, secrets)
                    rollout_host.write_json(snapshot / "compose.json", compose)

                with patch.object(os, "fchown"), patch.object(SimulatedStand, "migrate"):
                    stand = SimulatedStand(root)
                    with patch.object(stand, "prepare", side_effect=prepare):
                        # Save a previously confirmed snapshot using the new key too.
                        stand.apply(deploy(SECOND, b"active"))
                        stand.apply(deploy(FIRST, b"old"))
                        with self.assertRaisesRegex(rollout.RolloutError, "pending release retained"):
                            stand.apply(deploy(BROKEN, b"active"))
                    self.assertEqual(stand.running, BROKEN)

                    stand = SimulatedStand(root)
                    pending = stand.state["pending"]
                    current = stand.state["current"]
                    self.assertEqual(pending["commit_sha"], BROKEN)
                    self.assertEqual(current["commit_sha"], FIRST)
                    if action == "deploy":
                        # A failed replacement omitting Jira must still remember its last keys.
                        with patch.object(stand, "prepare", side_effect=prepare):
                            with self.assertRaisesRegex(rollout.RolloutError, "pending release retained"):
                                stand.apply(request(BROKEN, 1))
                        stand = SimulatedStand(root)
                        self.assertEqual(stand.state["current"], current)
                        self.assertEqual(stand.state["pending"]["adapters"], [])
                        self.assertEqual(stand.state["superseded_pending"], [pending])
                        pending = stand.state["pending"]

                    payload = deploy(target, b"active") if action == "deploy" else {"action": action, "sha": target}
                    with patch.object(stand, "prepare", side_effect=prepare), \
                         patch.object(stand, "switch", wraps=stand.switch) as switch:
                        with self.assertRaisesRegex(rollout.RolloutError, "service key was rotated"):
                            stand.apply({"action": "rollback", "sha": FIRST})
                        with self.assertRaisesRegex(rollout.RolloutError, "service key was rotated"):
                            stand.apply(deploy(FIRST, b"old"))
                        with patch.object(stand, "fetch", side_effect=rollout.RolloutError("pull failed")):
                            with self.assertRaisesRegex(rollout.RolloutError, "pull failed"):
                                stand.apply(payload)
                        switch.assert_not_called()
                        self.assertEqual(rollout_host.Stand(root).state["pending"], pending)

                        stand.apply(payload)
                        switch.assert_called_once()
                        self.assertEqual(switch.call_args.args[1:3], (current, pending))

                saved = rollout_host.Stand(root).state
                self.assertIsNone(saved["pending"])
                self.assertNotIn("superseded_pending", saved)
                self.assertEqual(saved["current"], saved["releases"][target])
                self.assertEqual(stand.running, target)
                self.assertIn(("check", target), stand.events)
                self.assertEqual((stand.path(saved["current"]) / "secrets" / key_path).read_bytes(), b"active")
                last = json.loads((root / "journal.jsonl").read_text().splitlines()[-1])
                self.assertEqual((last["action"], last["sha"], last["outcome"]), (action, target, "passed"))

    def test_process_file_allowlist_rejects_operator_key_and_path_traversal(self):
        files = request(FIRST, 1)["files"]
        self.assertEqual(rollout_host.decode_files(files, [])["oidc/stand"], (65532, b"TEST-OIDC-SECRET\n"))
        for name in ("age-key.txt", "adapter-ca.key", "oidc/../../payload"):
            with self.subTest(name=name), self.assertRaisesRegex(rollout.RolloutError, "process files"):
                rollout_host.decode_files({**files, name: "YQ=="}, [])

    @unittest.skipUnless(OPENSSL, "OpenSSL is required to verify generated certificates")
    def test_certificates_trust_only_installation_ca_and_last_one_year(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("installation", "foreign"):
                subprocess.run([OPENSSL, "req", "-x509", "-newkey", "ed25519", "-nodes", "-days", "730",
                                "-subj", f"/CN={name}", "-keyout", str(root / f"{name}.key"),
                                "-out", str(root / f"{name}.pem"), "-addext", "basicConstraints=critical,CA:TRUE"],
                               check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            raw = {**generated_values(), "oidc_client_secrets": {"stand": "OIDC"},
                   "adapter_ca_cert": (root / "installation.pem").read_text(),
                   "adapter_ca_key": (root / "installation.key").read_text(),
                   "adapters": {"jiracloud": {"owner_password": "owner", "app_password": "app",
                                       "master_key": base64.b64encode(bytes(32)).decode(),
                                        "service_key": "service", "previous_service_key": "rotating-in"}}}
            names, files = rollout.process_files(raw, manifest(FIRST, 1, adapter=True, adapter_name="jiracloud"), OPENSSL)
            self.assertEqual(names, ["jiracloud"])
            process_files = rollout_host.decode_files(files, names)
            self.assertNotIn(raw["adapter_ca_key"].encode(), [value for _, value in process_files.values()])
            self.assertEqual(process_files["adapter-ca.pem"][1], (root / "installation.pem").read_bytes())
            leaf = root / "leaf.pem"
            leaf.write_bytes(process_files["adapters/jiracloud/tls-cert.pem"][1])
            for name, passed in (("installation", True), ("foreign", False)):
                proc = subprocess.run([OPENSSL, "verify", "-verify_hostname", "adapter-jiracloud",
                                       "-CAfile", str(root / f"{name}.pem"), str(leaf)],
                                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
                self.assertEqual(proc.returncode == 0, passed)
            dates = subprocess.check_output([OPENSSL, "x509", "-in", str(leaf), "-noout", "-dates"], text=True)
            start, end = [datetime.strptime(line.split("=", 1)[1], "%b %d %H:%M:%S %Y GMT")
                          for line in dates.splitlines()]
            self.assertEqual((end - start).days, 365)

            stand = rollout_host.Stand(root)
            release = {**manifest(FIRST, 1, adapter=True, adapter_name="jiracloud"), "snapshot": FIRST}
            secrets_dir = stand.path(release) / "secrets"
            with patch.object(os, "fchown"):
                rollout_host.materialize_files(secrets_dir, process_files)
            for name in ("master-key", "service-key", rollout.PREVIOUS_SERVICE_KEY):
                self.assertEqual((secrets_dir / "adapters/jiracloud" / name).stat().st_mode & 0o777, 0o400)
            settings = {"tls_dir": str(root)}
            services = rollout_host.overrides(settings, names, release, secrets_dir)["services"]
            key_env = "ADAPTER_PREVIOUS_SERVICE_KEY_FILE"
            self.assertEqual(services["adapter-jiracloud"]["environment"][key_env], "/run/secrets/previous-service-key")
            self.assertIn(f"{secrets_dir}/adapters/jiracloud/previous-service-key:/run/secrets/previous-service-key:ro",
                          services["adapter-jiracloud"]["volumes"])
            for name in ("api", "worker", "adapter-jiracloud-migrate"):
                self.assertNotIn(key_env, services[name]["environment"])
                self.assertFalse(any("previous-service-key" in volume for volume in services[name]["volumes"]))
            version = json.dumps({"commit_sha": FIRST, "contract_version": "1", "schema_version": 3}).encode()
            expected = release["images"][rollout.ADAPTER + "jiracloud"]
            with patch.object(stand, "container", return_value="adapter-id"), \
                 patch.object(stand, "address", return_value="127.0.0.1"), \
                 patch.object(stand, "verify_image", return_value=expected) as verify_image, \
                 patch.object(rollout_host, "probe_http", side_effect=[version, b""]) as probe:
                self.assertEqual(stand.verify(release, "adapter-jiracloud"),
                                 {"image": expected, "schema_version": 3})
            verify_image.assert_called_once_with("adapter-id", "adapter-jiracloud", expected)
            self.assertEqual([args[3] for args, _ in probe.call_args_list], ["/version", "/readyz"])
            context = probe.call_args.args[4]
            self.assertTrue(context.check_hostname)
            self.assertEqual(len(context.get_ca_certs()), 1)
