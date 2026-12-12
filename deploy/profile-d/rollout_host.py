
#!/usr/bin/env python3
"""Run a serialized profile D deployment on the Linux Docker host."""
import base64
import http.client
import ipaddress
import json
import os
import re
import socket
import ssl
import stat
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID, uuid4

from prepare import ACCOUNT_SECRET_FILES
from rollout import (ADAPTER, ADAPTER_FILES, CORE_FILES, HERE, PREVIOUS_SERVICE_KEY, SHA, SLUG, RolloutError,
                     require, run, validate_manifest)


INFRASTRUCTURE = ("victorialogs", "postgres", "seaweedfs")
OBSERVABILITY = ("victoriametrics", "victorialogs", "grafana", "cadvisor")
OBSERVABILITY_CONFIG = {
    "victoriametrics": {"scrape.yaml": "/etc/victoriametrics/scrape.yaml"},
    "grafana": {
        "grafana-datasources.yaml": "/etc/grafana/provisioning/datasources/craftpulse.yaml",
        "grafana-dashboards.yaml": "/etc/grafana/provisioning/dashboards/craftpulse.yaml",
        "grafana-overview.json": "/etc/grafana/craftpulse-dashboards/overview.json",
        "grafana-alerts.yaml": "/etc/grafana/provisioning/alerting/craftpulse.yaml",
        "grafana-collection.json": "/etc/grafana/craftpulse-dashboards/collection.json",
    },
}
PROVIDERS = {"jiracloud": "jira_cloud", "confluencecloud": "confluence_cloud", "confluencedc": "confluence_dc"}
MVP09_ADAPTERS = ("github", "jenkins", "sonarqube", "confluencecloud", "git")
SOURCE_HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}")
GIT_CACHE_BYTES = 2 << 30
GIT_CACHE_TARGET = "/var/cache/craftpulse-git"
GIT_NETWORK_SCRIPT = "git-network.sh"
PROBE_TIMEOUT = 90


class RollbackKeyConflict(RolloutError):
    pass


def now():
    return datetime.now(timezone.utc).isoformat()


def write_json(path, data):
    temporary = path.with_suffix(".tmp")
    with temporary.open("w", encoding="utf-8") as stream:
        json.dump(data, stream, sort_keys=True)
        stream.write("\n")
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(path)
    if os.name == "posix":
        fd = os.open(path.parent, os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def decode_files(encoded, adapters):
    require(isinstance(encoded, dict), "invalid process files")
    owners = dict(CORE_FILES)
    owners.update({name: 65532 for name in ACCOUNT_SECRET_FILES.values() if name in encoded})
    owners.update({f"adapters/{name}/{file}": 65532 for name in adapters for file in ADAPTER_FILES})
    for adapter in adapters:
        previous = f"adapters/{adapter}/{PREVIOUS_SERVICE_KEY}"
        if previous in encoded:
            owners[previous] = 65532
    if adapters:
        owners["adapter-ca.pem"] = 0
    for name in encoded:
        if name.startswith("oidc/") and SLUG.fullmatch(name.removeprefix("oidc/")):
            owners[name] = 65532
    require(owners.keys() == encoded.keys(), "unexpected or missing process files")
    return {name: (uid, base64.b64decode(encoded[name], validate=True)) for name, uid in owners.items()}


def previous_service_key(directory):
    try:
        return (directory / PREVIOUS_SERVICE_KEY).read_bytes()
    except FileNotFoundError:
        return None


def materialize_files(root, files):
    for name, (uid, value) in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        mode = 0o444 if name == "adapter-ca.pem" else 0o400
        with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, mode), "wb") as stream:
            stream.write(value)
            os.fchmod(stream.fileno(), mode)
            os.fchown(stream.fileno(), uid, uid)


def install_config(settings, files):
    config = settings["install"]
    require(isinstance(config, dict) and all(isinstance(v, str) and v for v in config.values()),
            "invalid installation parameters")
    slugs = config["INSTALL_ORGANIZATIONS"].split(",")
    require(len(slugs) == len(set(slugs)) and all(SLUG.fullmatch(slug) for slug in slugs),
            "invalid installation organization list")
    expected = {"INSTALL_ORGANIZATIONS"}
    for slug in slugs:
        prefix = "ORG_" + slug.upper().replace("-", "_") + "_"
        expected.update(prefix + field for field in ("NAME", "OIDC_ISSUER", "OIDC_CLIENT_ID", "ADMIN_SUBJECT"))
    require(config.keys() == expected and {name for name in files if name.startswith("oidc/")} ==
            {f"oidc/{slug}" for slug in slugs}, "installation settings and OIDC files must match")
    return config


def source_hosts(settings, name):
    sources = settings.get("adapter_source_hosts", {})
    require(isinstance(sources, dict), "adapter_source_hosts must map adapters to DNS names")
    hosts = sources.get(name)
    require(isinstance(hosts, list) and hosts and all(
        isinstance(host, str) and len(host) <= 253 and SOURCE_HOST.fullmatch(host) for host in hosts
    ), f"provide adapter_source_hosts.{name} with the exact DNS names of the stand sources")
    return ",".join(hosts)


def git_installation_networks(value):
    require(isinstance(value, str) and value, "installation_networks is required for adapter-git")
    try:
        networks = [ipaddress.ip_network(cidr.strip(), strict=False) for cidr in value.split(",")]
    except ValueError:
        raise RolloutError("installation_networks must contain CIDR networks") from None
    return ", ".join(str(network) for network in ipaddress.collapse_addresses(
        network for network in networks if network.version == 4
    ))


def check_git_cache(path):
    require(os.path.ismount(path), "mount the dedicated Git cache filesystem first")
    stats = os.statvfs(path)
    require(stats.f_blocks * stats.f_frsize <= GIT_CACHE_BYTES, "Git cache filesystem exceeds 2 GiB")


def read_operator_smtp(path):
    require(isinstance(path, str) and Path(path).is_absolute(), "account_smtp_file must be an absolute path")
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o077,
                    "account_smtp_file must be a root-only regular file")
            raw = stream.read(16385)
            require(len(raw) <= 16384, "invalid account_smtp_file")
            return json.loads(raw)
    except (OSError, ValueError):
        raise RolloutError("cannot read account_smtp_file") from None


def apply_operator_smtp(settings, files):
    if "account_smtp_file" not in settings:
        return
    public = settings.get("account_login", {})
    require(isinstance(public, dict) and not any(k.startswith("SMTP_") for k in public)
            and "smtp-password" not in files, "choose one source for SMTP settings")
    config = read_operator_smtp(settings["account_smtp_file"])
    require(isinstance(config, dict) and config.keys() == {"account_login", "smtp_password"},
            "invalid account_smtp_file fields")
    env = config["account_login"]
    expected = {"SMTP_FROM", "SMTP_USERNAME", "SMTP_HOST", "SMTP_PORT", "SMTP_TLS_MODE"}
    require(isinstance(env, dict) and env.keys() == expected and all(
        isinstance(value, str) and value and not any(ch in value for ch in "\r\n\0")
        for value in env.values()
    ) and env["SMTP_TLS_MODE"] in ("starttls", "implicit"), "invalid operator SMTP connection")
    pw = config["smtp_password"]
    require(isinstance(pw, str) and pw and not any(ch in pw for ch in "\r\n\0"), "invalid operator SMTP password")
    settings["account_login"] = {**public, **env}
    files["smtp-password"] = (65532, (pw + "\n").encode())


def account_api(core, settings, secret_dir):
    options = settings.get("account_login", {})
    allowed = {"GITHUB_OAUTH_CLIENT_ID", "SMTP_HOST", "SMTP_FROM", "SMTP_PORT", "SMTP_TLS_MODE", "SMTP_USERNAME"}
    require(isinstance(options, dict) and options.keys() <= allowed and all(
        isinstance(value, str) and value.strip() and not any(ch in value for ch in "\r\n\0")
        for value in options.values()
    ), "invalid account_login settings")
    if any(key.startswith("SMTP_") for key in options):
        require("SMTP_HOST" in options and "SMTP_FROM" in options, "set SMTP_HOST and SMTP_FROM together")
        require(options.get("SMTP_TLS_MODE", "starttls") in ("starttls", "implicit", "plain"),
                "unsupported SMTP_TLS_MODE")
    env = {**core["environment"], **options}
    mounts = list(core.get("volumes", []))
    for key, secret, envfile in (
        ("GITHUB_OAUTH_CLIENT_ID", "github_oauth_client_secret", "GITHUB_OAUTH_CLIENT_SECRET_FILE"),
        ("SMTP_USERNAME", "smtp_password", "SMTP_PASSWORD_FILE"),
    ):
        filename = ACCOUNT_SECRET_FILES[secret]
        path = Path(secret_dir) / filename
        require((key in options) == path.is_file(), f"account_login.{key} and SOPS {secret} must be set together")
        if key in options:
            target = f"/run/secrets/{filename}"
            env[envfile] = target
            mounts.append(f"{path}:{target}:ro")
    api = {**core, "environment": env}
    if mounts:
        api["volumes"] = mounts
    return api


def overrides(settings, adapters, manifest, secret_dir):
    network_env = {
        "INSTALLATION_NETWORKS": settings.get("installation_networks", ""),
        "SOURCE_PRIVATE_NETWORKS": settings.get("source_private_networks", ""),
    }
    services = {"nginx": {"volumes": [
        f"{settings['tls_dir']}/tls-cert.pem:/run/secrets/tls-cert.pem:ro",
        f"{settings['tls_dir']}/tls-key.pem:/run/secrets/tls-key.pem:ro",
    ]}}
    core = {"environment": dict(network_env)}
    if adapters:
        keys = "/run/secrets/adapter-keys"
        core["environment"].update({
            "ADAPTER_CA_FILE": "/run/secrets/adapter-ca.pem",
            "BUILTIN_ADAPTERS": ",".join(
                f"{PROVIDERS.get(name, name)}=https://adapter-{name}:8443" for name in adapters
            ),
            "ADAPTER_SERVICE_KEYS_DIR": keys,
        })
        core["volumes"] = [f"{secret_dir}/adapter-ca.pem:/run/secrets/adapter-ca.pem:ro"] + [
            f"{secret_dir}/adapters/{name}/service-key:{keys}/{PROVIDERS.get(name, name)}:ro"
            for name in adapters
        ]
    services.update(api=account_api(core, settings, secret_dir), worker=core)
    if socket := settings.get("cloud_docker_socket"):
        require(Path(socket).is_absolute() and Path(socket).is_socket(),
                "cloud_docker_socket must point to a dedicated Docker socket")
        core["group_add"] = [str(Path(socket).stat().st_gid)]
        core["environment"]["CRAFTPULSE_CLOUD_SOCKET"] = "/run/craftpulse/cloud.sock"
        core.setdefault("volumes", []).append(f"{socket}:/run/craftpulse/cloud.sock")
    for name in adapters:
        service = f"adapter-{name}"
        database = f"adapter_{name}"
        common_env = {
            "DATABASE_MAX_CONNS": "2",
            "GOMEMLIMIT": "96MiB" if name == "git" else "36MiB",
            "DATABASE_URL": f"postgres://{database}@postgres:5432/{database}?sslmode=disable",
            "DATABASE_PASSWORD_FILE": "/run/secrets/db-password",
            "ADAPTER_MASTER_KEY_VERSION": str(settings.get("adapter_master_key_versions", {}).get(name, 1)),
            "ADAPTER_MASTER_KEY_FILE": "/run/secrets/master-key",
        }
        def volume(file, target):
            return f"{secret_dir}/adapters/{name}/{file}:/run/secrets/{target}:ro"

        memory = "256m" if name == "git" else "48m"
        if socket and name in ("github", "gitlab"):
            memory = "256m"
            common_env["GOMEMLIMIT"] = "196MiB"
        common = {
            "image": manifest["images"][ADAPTER + name],
            "cgroup_parent": "${CGROUP_PARENT:?Set the resource slice for the stand}",
            "cpus": "${CONTAINER_CPUS:-4}",
            "mem_limit": memory, "memswap_limit": memory,
        }
        services[service] = {
            **common, "restart": "unless-stopped", "stop_grace_period": "40s", "networks": ["data", "edge"],
            "environment": {
                **common_env, "HTTP_ADDR": ":8443",
                "TLS_CERT_FILE": "/run/secrets/tls-cert.pem", "TLS_KEY_FILE": "/run/secrets/tls-key.pem",
                "ADAPTER_SERVICE_KEY_FILE": "/run/secrets/service-key",
                **network_env,
            },
            "volumes": [volume("app-password", "db-password")] + [volume(file, file) for file in
                        ("master-key", "service-key", "tls-cert.pem", "tls-key.pem")],
        }
        if (Path(secret_dir) / "adapters" / name / PREVIOUS_SERVICE_KEY).is_file():
            services[service]["environment"]["ADAPTER_PREVIOUS_SERVICE_KEY_FILE"] = f"/run/secrets/{PREVIOUS_SERVICE_KEY}"
            services[service]["volumes"].append(volume(PREVIOUS_SERVICE_KEY, PREVIOUS_SERVICE_KEY))
        if name in MVP09_ADAPTERS:
            hosts = source_hosts(settings, name)
            environment = services[service]["environment"]
            if socket and name == "github" and "codeload.github.com" not in hosts.split(","):
                hosts += ",codeload.github.com"
            environment["SOURCE_ALLOWED_HOSTS"] = hosts
        if name == "git":
            cache = Path(settings["git_cache_path"])
            require(cache.is_absolute(), "git_cache_path must be absolute")
            services[service].update(
                cpus=1.0, user="0:0", entrypoint=["/bin/sh", f"/etc/craftpulse/{GIT_NETWORK_SCRIPT}"],
                cap_drop=["ALL"], cap_add=["NET_ADMIN", "SETUID", "SETGID"],
                security_opt=["no-new-privileges:true"],
            )
            services[service]["environment"].update(
                GIT_CACHE_DIR=GIT_CACHE_TARGET, GIT_CACHE_MAX_BYTES=str(GIT_CACHE_BYTES),
                SOURCE_PRIVATE_NETWORKS="",
                GIT_INSTALLATION_IPV4_NETWORKS=git_installation_networks(network_env["INSTALLATION_NETWORKS"]),
            )
            services[service]["volumes"].extend([
                f"{Path(secret_dir).parent / GIT_NETWORK_SCRIPT}:/etc/craftpulse/{GIT_NETWORK_SCRIPT}:ro",
                {"type": "bind", "source": str(cache), "target": GIT_CACHE_TARGET,
                 "bind": {"create_host_path": False}},
            ])
        if name == "jiracloud":
            services[service]["environment"]["SOURCE_PRIVATE_NETWORKS"] = ""
        if name in ("gitlab", "jiracloud", *MVP09_ADAPTERS):
            services[service]["environment"]["ADAPTER_METRICS_ADDR"] = ":9090"
            services[service]["healthcheck"] = {
                "test": ["CMD", "/usr/local/bin/adapter", "healthcheck"],
                "interval": "10s", "timeout": "3s", "retries": 5,
            }
        services[f"{service}-migrate"] = {
            **common, "profiles": ["migration"], "networks": ["data"], "command": ["migrate"],
            "environment": {**common_env, "DATABASE_URL":
                            f"postgres://{database}_owner@postgres:5432/{database}?sslmode=disable"},
            "volumes": [volume("owner-password", "db-password"), volume("master-key", "master-key")],
        }
    override = {"services": services}
    data_volumes = settings.get("stand_data_volumes")
    if data_volumes is not None:
        require(isinstance(data_volumes, dict) and data_volumes.keys() == {"postgres", "objects"} and
                all(isinstance(name, str) and name for name in data_volumes.values()) and
                len(set(data_volumes.values())) == 2,
                "stand_data_volumes must name distinct existing postgres and objects volumes")
        override["volumes"] = {
            role: {"name": name, "external": True} for role, name in data_volumes.items()
        }
    routes = settings.get("edge_dns", {})
    require(isinstance(routes, dict), "edge_dns must map services to DNS records")
    for service, records in routes.items():
        require(service in services and service in {"api", "worker", "adapter-gitlab", "adapter-jenkins", "adapter-sonarqube"},
                "unsupported edge_dns service")
        require(isinstance(records, dict) and all(isinstance(host, str) and SOURCE_HOST.fullmatch(host)
                                                  for host in records), "invalid edge_dns name")
        try:
            services[service] = {**services[service], "extra_hosts": {
                host: str(ipaddress.IPv4Address(address)) for host, address in records.items()
            }}
        except (ValueError, TypeError):
            raise RolloutError("edge_dns requires IPv4 addresses") from None

    return override


def probe_http(ip, dns, port, path, tls):
    with socket.create_connection((ip, port), timeout=3) as connection:
        conn = tls.wrap_socket(connection, server_hostname=dns) if tls else connection
        with conn:
            conn.sendall(f"GET {path} HTTP/1.1\r\nHost: {dns}\r\nConnection: close\r\n\r\n".encode("ascii"))
            with http.client.HTTPResponse(conn) as response:
                response.begin()
                if response.status != 200:
                    raise RolloutError(f"{path} returned HTTP {response.status}")
                return response.read(65536)


def adapter_sources(*releases):
    return {name: release for release in reversed(releases) if release for name in release["adapters"]}


class Stand:
    def __init__(self, root, config_dir=HERE):
        self.root = root
        self.config_dir = config_dir
        self.state_path = root / "state.json"
        self.state = (json.loads(self.state_path.read_bytes()) if self.state_path.exists() else
                      {"current": None, "releases": {}, "pending": None})

    def save(self):
        write_json(self.state_path, self.state)

    def journal(self, release, action, outcome, *, rollback=False, runtime=None, reason=None):
        event = {"time": now(), "action": action, "outcome": outcome, "rollback": rollback,
                 "sha": release["commit_sha"], "images": release["images"]}
        if runtime is not None:
            event["runtime"] = runtime
        if reason is not None:
            event["reason"] = reason
        with (self.root / "journal.jsonl").open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(event, sort_keys=True) + "\n")
            stream.flush()
            os.fsync(stream.fileno())

    def path(self, release):
        return self.root / "releases" / release["snapshot"]

    def compose_args(self, release, *arguments):
        return ["docker", "compose", "--project-directory", str(self.config_dir), "--env-file", "/dev/null",
                "-f", str(self.path(release) / "compose.json"), *arguments]

    def compose(self, release, label, *args, **kwargs):
        return run(label, self.compose_args(release, *args), **kwargs)

    def prepare(self, release, files):
        path = self.path(release)
        path.mkdir(parents=True)
        settings = json.loads((self.config_dir / "rollout.json").read_bytes())
        apply_operator_smtp(settings, files)
        required = settings.get("required_adapters", [])
        require(isinstance(required, list) and all(isinstance(name, str) and name in release["adapters"]
                                                  for name in required),
                "a required stand adapter is missing from the release or SOPS bundle")
        versions = settings.get("adapter_master_key_versions", {})
        require(isinstance(versions, dict) and all(
            type(v) is int and 0 < v < 2**31 for v in versions.values()
        ), "adapter master key versions must be positive PostgreSQL integers")
        release["install"] = install_config(settings, files)
        tls_dir, catalog = Path(settings["tls_dir"]), Path(settings["check_profiles"])
        require(tls_dir.is_absolute() and all((tls_dir / name).is_file() for name in ("tls-cert.pem", "tls-key.pem")),
                "install the edge TLS certificate and key first")
        require(catalog.is_absolute() and catalog.is_file(), "provide the check profile catalog")
        release["backup_recipient"] = settings["backup_recipient"]
        require(isinstance(release["backup_recipient"], str) and
                release["backup_recipient"].startswith("age1"), "provide the public age backup recipient")
        previous = [*self.pending_sources(), self.state["current"]]
        current = previous[0]
        if current:
            old = self.path(current) / "secrets"
            stable = ("postgres-password", "postgres-owner-password", "postgres-app-password",
                      "postgres-backup-password", "core-master-key", "seaweedfs.json", "grafana-password")
            require(all((old / name).read_bytes() == files[name][1] for name in stable),
                    "database, storage or master keys differ from the active release; rotate separately")
            sources = adapter_sources(*previous)
            for name in sources.keys() & set(release["adapters"]):
                source = sources[name]
                keys = self.path(source) / "secrets"
                stable_keys = (f"adapters/{name}/{file}" for file in ("owner-password", "app-password", "master-key"))
                require(all((keys / key).read_bytes() == files[key][1] for key in stable_keys),
                        "database, storage or master keys differ from the active release; rotate separately")
                require(self.adapter_key_version(source, name) == str(versions.get(name, 1)),
                        "adapter master key versions differ from the active release; rotate separately")
        secret_dir = path / "secrets"
        materialize_files(secret_dir, files)
        catalog_snapshot = path / "check-profiles.yaml"
        catalog_snapshot.write_bytes(catalog.read_bytes())
        catalog_snapshot.chmod(0o444)
        override = overrides(settings, release["adapters"], release, secret_dir)
        if "git" in release["adapters"]:
            check_git_cache(settings["git_cache_path"])
            (path / GIT_NETWORK_SCRIPT).write_bytes((self.config_dir / GIT_NETWORK_SCRIPT).read_bytes())
        # New bind sources make Compose reload scrape targets and provision Grafana on deploy.
        for service, mounts in OBSERVABILITY_CONFIG.items():
            volumes = []
            for name, target in mounts.items():
                snapshot = path / name
                snapshot.write_bytes((self.config_dir / "observability" / name).read_bytes())
                snapshot.chmod(0o444)
                volumes.append(f"{snapshot}:{target}:ro")
            override["services"][service] = {"volumes": volumes}
        override_file = path / "override.json"
        write_json(override_file, override)

        env_file = path / "release.env"
        env_file.write_text("\n".join((
            f"SECRETS_DIR={secret_dir}", f"CHECK_PROFILES_PATH={catalog_snapshot}",
            f"CRAFTPULSE_SERVER_IMAGE={release['images']['craftpulse-server']}",
            f"CRAFTPULSE_FRONTEND_IMAGE={release['images']['craftpulse-frontend']}",
        )) + "\n", encoding="utf-8")
        rendered = run("validate Compose configuration", [
            "docker", "compose", "--project-directory", str(self.config_dir),
            "--env-file", str(self.config_dir / ".env"), "--env-file", str(env_file),
            "-f", str(self.config_dir / "compose.yaml"), "-f", str(self.config_dir / "compose.stand.yaml"),
            "-f", str(override_file),
            "--profile", "migration", "config", "--format", "json",
        ])
        compose = json.loads(rendered)
        if current:
            previous = json.loads((self.path(current) / "compose.json").read_bytes())
            require(all(previous["volumes"][name]["name"] == compose["volumes"][name]["name"]
                        for name in ("postgres", "objects")),
                    "stand data volumes differ from the active release")
        for volume in override.get("volumes", {}).values():
            name = volume["name"]
            containers = run("check existing stand data volume", [
                "docker", "ps", "--filter", f"volume={name}", "--format",
                '{{.ID}} {{.Label "com.docker.compose.project"}}',
            ]).decode().splitlines()
            require(all(row.split()[1:] == [compose["name"]] for row in containers),
                    f"stand data volume {name} is in use outside the rollout project")
        write_json(path / "compose.json", compose)
        override_file.unlink()
        env_file.unlink()

    def fetch(self, release):
        names = ["craftpulse-server", "craftpulse-frontend", *(ADAPTER + name for name in release["adapters"])]
        for name in names:
            run(f"pull {name} by digest", ["docker", "pull", release["images"][name]], timeout=900)

    def adapter_key_version(self, release, name):
        compose = json.loads((self.path(release) / "compose.json").read_bytes())
        return compose["services"][f"adapter-{name}"]["environment"]["ADAPTER_MASTER_KEY_VERSION"]

    def check_rollback_keys(self, release, *previous):
        sources = adapter_sources(*previous)
        for name in sources.keys() & set(release["adapters"]):
            source = sources[name]
            previous_keys = self.path(release) / "secrets/adapters" / name
            active_keys = self.path(source) / "secrets/adapters" / name
            if (self.adapter_key_version(release, name) != self.adapter_key_version(source, name)
                    or (previous_keys / "master-key").read_bytes() != (active_keys / "master-key").read_bytes()):
                raise RollbackKeyConflict(
                    f"adapter {name} master key was rotated; deploy the older SHA with the active bundle")
            if (previous_keys / "service-key").read_bytes() != (active_keys / "service-key").read_bytes():
                raise RollbackKeyConflict(
                    f"adapter {name} service key was rotated; deploy the older SHA with the active bundle")
            if previous_service_key(previous_keys) not in (None, previous_service_key(active_keys)):
                raise RollbackKeyConflict(
                    f"adapter {name} would accept a retired service key; deploy the older SHA with the active bundle")

    def database(self, release, name, sql):
        return self.compose(release, "query PostgreSQL", "exec", "-T", "postgres", "psql",
                            "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", name, "-c", sql).strip()

    def schema(self, release, name):
        if self.database(release, name, "SELECT to_regclass('public.goose_db_version') IS NOT NULL") == b"f":
            return 0
        return int(self.database(release, name, "SELECT COALESCE(max(version_id), 0) "
                                               "FROM public.goose_db_version WHERE is_applied"))

    def backup(self, release, database):
        directory = self.root / "backups"
        directory.mkdir(exist_ok=True)
        target = directory / f"{release['snapshot']}-{database}.dump.age"
        temporary = target.with_suffix(".tmp")
        command = self.compose_args(release, "exec", "-T", "postgres", "sh", "-ec",
            'PGPASSWORD=$(cat "$CRAFTPULSE_BACKUP_PASSWORD_FILE") '
            'exec pg_dump -h 127.0.0.1 -U craftpulse_backup --enable-row-security -Fc -d "$1"', "backup", database)
        try:
            with temporary.open("xb") as stream, subprocess.Popen(
                    command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as dump:
                # Feed age directly, keeping the unencrypted archive off disk.
                try:
                    result = subprocess.run(["age", "-r", release["backup_recipient"]], stdin=dump.stdout,
                                            stdout=stream, stderr=subprocess.DEVNULL, timeout=900, check=False)
                    require(result.returncode == 0 and dump.wait(timeout=30) == 0 and stream.tell() > 0,
                            f"backup failed for {database}")
                    os.fsync(stream.fileno())
                finally:
                    if dump.poll() is None:
                        dump.kill()
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)

    def migrate(self, release):
        self.compose(release, "start infrastructure", "up", "-d", "--no-recreate", "--wait", "--wait-timeout", "180",
                     *INFRASTRUCTURE, timeout=210)
        targets = [("craftpulse", "migrate", release["core_schema_version"])]
        for name in release["adapters"]:
            database = f"adapter_{name}"
            source = self.path(release) / "secrets" / "adapters" / name
            self.compose(release, f"prepare database for {name}", "run", "--rm", "--no-deps", "-T",
                         "--user", "0:0", "--entrypoint", "sh",
                         "-v", f"{self.config_dir.parent / 'postgres/adapter-db.sh'}:/adapter-db.sh:ro",
                         "-v", f"{source / 'owner-password'}:/run/adapter-owner:ro",
                         "-v", f"{source / 'app-password'}:/run/adapter-app:ro",
                         "postgres", "-ec",
                         'export PGHOST=postgres PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; '
                         'export ADAPTER_OWNER_PASSWORD_FILE=/run/adapter-owner ADAPTER_PASSWORD_FILE=/run/adapter-app; '
                         'exec sh /adapter-db.sh "$1"', "init", name)
            targets.append((database, f"adapter-{name}-migrate", release["adapter_schema_versions"][ADAPTER + name]))
        for database, service, expected in targets:
            current = self.schema(release, database)
            # The core command can apply River migrations even when Goose is current.
            if current < expected or (service == "migrate" and current == expected):
                self.backup(release, database)
                self.compose(release, f"migrate {database}", "run", "--rm", "--no-deps", "-T", service, timeout=900)
                require(self.schema(release, database) == expected, f"migration did not reach expected schema: {database}")

    def container(self, release, service):
        container = self.compose(release, "find service", "ps", "-q", service).decode().strip()
        require(container, f"{service} is not running")
        return container

    def verify_image(self, container, service, expected):
        image_id = run("inspect running image ID", ["docker", "inspect", "--format", "{{.Image}}", container],
                       timeout=10).decode().strip()
        digests = json.loads(run("inspect running image digests", [
            "docker", "image", "inspect", "--format", "{{json .RepoDigests}}", image_id,
        ], timeout=10))
        require(expected in (digests or []), f"{service} is running an image other than {expected}")
        return expected

    def address(self, container, service):
        networks = json.loads(run("inspect service network", ["docker", "inspect", "--format",
                              "{{json .NetworkSettings.Networks}}", container], timeout=10))
        for name, network in networks.items():
            if name.endswith("_edge") and network["IPAddress"]:
                return network["IPAddress"]
        raise RolloutError(f"{service} has no edge address")

    def verify(self, release, service):
        adapter = service.removeprefix("adapter-") if service.startswith("adapter-") else None
        tls = None
        if adapter:
            tls = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            tls.load_verify_locations(cafile=str(self.path(release) / "secrets/adapter-ca.pem"))
        minimum = release["adapter_schema_versions"][ADAPTER + adapter] if adapter else release["core_schema_version"]
        expected = release["images"][ADAPTER + adapter if adapter else "craftpulse-server"]
        deadline = time.monotonic() + PROBE_TIMEOUT
        reason = "no response"
        while time.monotonic() < deadline:
            try:
                container = self.container(release, service)
                ip = self.address(container, service)
                port = 8443 if adapter else 8080
                version = json.loads(probe_http(ip, service, port, "/version", tls))
                require(isinstance(version, dict), "invalid /version response")
                require(version.get("commit_sha") == release["commit_sha"], "unexpected release SHA")
                schema = version.get("schema_version")
                require(type(schema) is int and schema >= minimum, f"schema unavailable or below {minimum}")
                require(not adapter or version.get("contract_version") == release["adapter_contract_version"],
                        "unexpected adapter contract")
                probe_http(ip, service, port, "/readyz", tls)
            except RolloutError as exc:
                reason = str(exc)
            except ssl.SSLError:
                reason = "TLS check failed"
            except (OSError, ValueError, http.client.HTTPException):
                reason = "probe unreachable or invalid"
            else:
                return {"image": self.verify_image(container, service, expected), "schema_version": schema}
            time.sleep(1)
        raise RolloutError(f"{service} did not pass release version and readiness checks: {reason}")

    def check_installation(self, release):
        flags = ["-e", "RELEASE_IMAGES=" + ",".join(f"{key}={value}" for key, value in release["images"].items())]
        for key, value in release["install"].items():
            flags.extend(("-e", f"{key}={value}"))
        for slug in release["install"]["INSTALL_ORGANIZATIONS"].split(","):
            key = "ORG_" + slug.upper().replace("-", "_") + "_OIDC_CLIENT_SECRET_FILE"
            target = f"/run/secrets/install-oidc-{slug}"
            flags.extend(("-e", f"{key}={target}", "-v", f"{self.path(release) / 'secrets/oidc' / slug}:{target}:ro"))
        output = self.compose(release, "installation check", "run", "--rm", "--no-deps", "-T", *flags,
                              "api", "/usr/local/bin/api", "install")
        for line in output.splitlines():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if (isinstance(event, dict) and event.get("message") == "installation protocol"
                    and event.get("release_sha") == release["commit_sha"] and event.get("outcome") == "passed"
                    and isinstance(event.get("protocol_id"), str)):
                protocol_id = UUID(event["protocol_id"])
                print(f"Installation protocol {protocol_id} passed", flush=True)
                return
        raise RolloutError("installation check did not issue a passed protocol for the release")

    def switch(self, release, previous, *interrupted):
        if (self.path(release) / GIT_NETWORK_SCRIPT).is_file():
            compose = json.loads((self.path(release) / "compose.json").read_bytes())
            git = compose["services"]["adapter-git"]
            check_git_cache(next(volume["source"] for volume in git["volumes"]
                                 if volume["target"] == GIT_CACHE_TARGET))
        for core in ("worker", "api"):
            self.compose(release, f"restart {core}", "up", "-d", "--no-deps", "--pull", "never", "--force-recreate", core)
        runtime = {}
        for name in release["adapters"]:
            service = f"adapter-{name}"
            if interrupted or self.adapter_changed(release, previous, name):
                self.compose(release, f"restart {service}", "up", "-d", "--no-deps", "--pull", "never",
                             "--force-recreate", service)
            runtime[service] = self.verify(release, service)
        sources = adapter_sources(*interrupted, previous)
        for name in sorted(sources.keys() - set(release["adapters"])):
            self.compose(sources[name], f"stop removed adapter-{name}", "stop", f"adapter-{name}")
        self.compose(release, "start frontend", "up", "-d", "--no-deps", "--pull", "never", "--wait",
                     "--wait-timeout", str(PROBE_TIMEOUT), "nginx")
        nginx = self.container(release, "nginx")
        runtime["nginx"] = {"image": self.verify_image(nginx, "nginx", release["images"]["craftpulse-frontend"])}
        for core in ("worker", "api"):
            runtime[core] = self.verify(release, core)
        self.compose(release, "apply observability configuration", "up", "-d", "--no-deps", "--wait",
                     "--wait-timeout", "180", *OBSERVABILITY, timeout=210)
        return runtime

    def adapter_changed(self, release, previous, name):
        if not previous or name not in previous["adapters"]:
            return True
        if release["images"][ADAPTER + name] != previous["images"][ADAPTER + name]:
            return True
        relative = f"secrets/adapters/{name}"
        before, after = self.path(previous), self.path(release)
        if any((before / relative / file).read_bytes() != (after / relative / file).read_bytes()
               for file in ("master-key", "app-password", "service-key", "tls-cert.pem", "tls-key.pem")):
            return True
        if previous_service_key(before / relative) != previous_service_key(after / relative):
            return True
        if (before / "secrets/adapter-ca.pem").read_bytes() != (after / "secrets/adapter-ca.pem").read_bytes():
            return True
        return not self.compose(release, f"find adapter-{name}", "ps", "-q", f"adapter-{name}").strip()

    def pending_sources(self):
        pending = self.state["pending"]
        return [pending, *self.state.get("superseded_pending", [])] if pending else []

    def recover(self, *, allow_replacement=False):
        pending = self.state["pending"]
        if pending is None:
            return
        previous = self.state["current"]
        if not previous:
            self.compose(pending, "stop failed first deployment", "stop", "worker", "api", "nginx",
                         *(f"adapter-{name}" for name in pending["adapters"]))
            self.journal(pending, "recover", "stopped")
        else:
            try:
                sources = self.pending_sources()
                self.check_rollback_keys(previous, *sources)
                print(f"Restoring {previous['commit_sha']}", flush=True)
                runtime = self.switch(previous, pending, *sources[1:])
            except (RolloutError, OSError, ValueError, KeyError, TypeError) as exc:
                reason = str(exc) if isinstance(exc, RolloutError) else "could not read release configuration or state"
                self.journal(previous, "automatic-rollback", "failed", rollback=True, reason=reason)
                if allow_replacement and isinstance(exc, RollbackKeyConflict):
                    return
                raise RolloutError("automatic rollback failed; pending release retained for retry") from None
            self.journal(previous, "automatic-rollback", "passed", rollback=True, runtime=runtime)
        self.state["pending"] = None
        self.state.pop("superseded_pending", None)
        self.save()

    def apply(self, request):
        action, sha = request["action"], request["sha"]
        require(action in ("deploy", "rollback") and SHA.fullmatch(sha), "invalid release request")
        self.recover(allow_replacement=True)
        interrupted = self.pending_sources()
        current = self.state["current"]
        rollback = action == "rollback"
        if rollback:
            release = self.state["releases"].get(sha)
            require(release is not None, "rollback requires a previously successful release on this stand")
            self.check_rollback_keys(release, *interrupted, current)
        else:
            release = validate_manifest(request["manifest"], sha)
            adapters = request["adapters"]
            require(isinstance(adapters, list) and adapters == sorted(set(adapters)) and
                    {ADAPTER + name for name in adapters} <= release["adapter_schema_versions"].keys(), "invalid deployed adapters")
            release.update(adapters=adapters, snapshot=f"{sha}-{uuid4().hex[:12]}")
        self.journal(release, action, "started", rollback=rollback)
        switch_started = False
        try:
            self.fetch(release)
            if not rollback:
                self.prepare(release, decode_files(request["files"], release["adapters"]))
                self.check_rollback_keys(release, *interrupted)
                self.migrate(release)

            # Keep the last key snapshot for adapters omitted by an interrupted replacement.
            seen = set(release["adapters"])
            superseded = []
            for source in interrupted:
                if not seen.issuperset(source["adapters"]):
                    superseded.append(source)
                    seen.update(source["adapters"])
            if superseded:
                self.state["superseded_pending"] = superseded
            else:
                self.state.pop("superseded_pending", None)
            self.state["pending"] = release
            self.save()
            switch_started = True
            runtime = self.switch(release, current, *interrupted)
            self.check_installation(release)
        except (RolloutError, OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as exc:
            reason = (str(exc) if isinstance(exc, RolloutError)
                      else "deployment failed while preparing configuration or accessing stand state")
            self.journal(release, action, "failed", rollback=rollback, reason=reason)
            if switch_started:
                self.recover()
            if isinstance(exc, RolloutError):
                raise
            raise RolloutError(reason) from None
        self.state["current"] = release
        self.state["releases"][sha] = release
        self.state["pending"] = None
        self.state.pop("superseded_pending", None)
        self.save()
        self.journal(release, action, "passed", rollback=rollback, runtime=runtime)
        print(f"{action} {sha} passed", flush=True)


def main():
    import fcntl

    os.umask(0o077)
    try:
        require(os.geteuid() == 0 and len(sys.argv) == 2, "run the stand command as root with its state directory")
        root = Path(sys.argv[1]).resolve()
        require(not root.is_relative_to(HERE.parents[1]), "keep deploy state outside the checkout")
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        require(root.stat().st_uid == 0 and not root.stat().st_mode & 0o077, "state directory must be root-only")
        limit = 4 * 1024 * 1024
        payload = sys.stdin.buffer.read(limit + 1)
        require(len(payload) <= limit, "release request is too large")
        request = json.loads(payload)
        with (root / "lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise RolloutError("another stand operation is running") from None
            Stand(root).apply(request)
    except RolloutError as exc:
        print(exc, file=sys.stderr)
    except (KeyError, OSError, TypeError, ValueError):
        print("Invalid rollout request or inaccessible stand state", file=sys.stderr)
    else:
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
