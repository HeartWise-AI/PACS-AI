#!/usr/bin/env python3
"""The archive database recipes must not start from a committed password or publish that database on the host.

Run:
  python3 platform/app/.recipes/test_archive_db_credential.py

PostgreSQL server binaries (initdb, postgres, pg_ctl, psql) and PyYAML are required.
The remote-login check fails while a tracked env file still supplies POSTGRES_PASSWORD
and the archive service still publishes container port 5432.
"""

import os
import re
import socket
import subprocess
import tempfile
import unittest
from pathlib import Path

import yaml

REPO = Path(__file__).resolve().parents[3]
RECIPES = (
    REPO / "platform/app/.recipes/Nginx-Dcm4chee",
    REPO / "platform/app/.recipes/Nginx-Dcm4chee-Keycloak",
)
IDENTIFIER = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
OPERATOR_PLACEHOLDER = "operator-supplied-placeholder"


def parse_env_file(path, project_env):
    """Parse an env file the way the Compose specification describes env_file values."""
    parsed = {}
    for raw_line in Path(path).read_text().splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            parsed[line] = None
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if value.startswith("'") and value.endswith("'") and len(value) >= 2:
            parsed[key] = value[1:-1].replace("\\'", "'")
            continue
        if value.startswith('"') and value.endswith('"') and len(value) >= 2:
            decoded = bytes(value[1:-1], "utf-8").decode("unicode_escape")
            parsed[key] = interpolate(decoded, project_env)
            continue
        if " #" in value:
            value = value.split(" #", 1)[0]
        parsed[key] = interpolate(value, project_env)
    return parsed


def interpolate(value, project_env):
    """Apply Compose ${VAR:?err} / ${VAR} / $VAR substitution. Other forms stay literal."""

    def replace_braced(match):
        body = match.group(1)
        if ":?" in body:
            name, _, err = body.partition(":?")
            current = project_env.get(name)
            if current is None or current == "":
                raise RuntimeError(err or f"missing {name}")
            return current
        if body.startswith("?"):
            return match.group(0)
        name = body
        return project_env.get(name, "")

    value = re.sub(r"\$\{([^}]+)\}", replace_braced, value)
    value = re.sub(
        r"\$([A-Za-z_][A-Za-z0-9_]*)",
        lambda match: project_env.get(match.group(1), ""),
        value,
    )
    return value


def environment_map(service):
    env = service.get("environment")
    if not env:
        return {}
    if isinstance(env, list):
        mapped = {}
        for item in env:
            if "=" in item:
                key, value = item.split("=", 1)
                mapped[key] = value
            else:
                mapped[item] = None
        return mapped
    return dict(env)


def env_file_paths(service, recipe_dir):
    entries = service.get("env_file") or []
    if isinstance(entries, str):
        entries = [entries]
    paths = []
    for entry in entries:
        raw = entry.get("path") if isinstance(entry, dict) else entry
        path = Path(raw)
        if not path.is_absolute():
            path = recipe_dir / path
        paths.append(path)
    return paths


def is_tracked(path):
    relative = path.resolve().relative_to(REPO)
    result = subprocess.run(
        ["git", "ls-files", "--error-unmatch", "--", str(relative)],
        cwd=REPO,
        capture_output=True,
        text=True,
    )
    return result.returncode == 0


def parse_short_port(spec):
    protocol = "tcp"
    if "/" in spec:
        spec, protocol = spec.rsplit("/", 1)
    host_ip = "0.0.0.0"
    if spec.startswith("["):
        end = spec.index("]")
        host_ip = spec[1:end]
        rest = spec[end + 1 :]
        parts = [part for part in rest.split(":") if part != ""]
        if len(parts) == 1:
            return host_ip, None, parts[0], protocol
        return host_ip, parts[0], parts[1], protocol
    parts = spec.split(":")
    if len(parts) == 1:
        return host_ip, None, parts[0], protocol
    if len(parts) == 2:
        return host_ip, parts[0], parts[1], protocol
    return parts[0], parts[1], parts[2], protocol


def published_database_ports(service):
    """Host bindings for container port 5432. An omitted host IP binds every interface."""
    bindings = []
    for entry in service.get("ports") or []:
        if isinstance(entry, dict):
            target = str(entry.get("target", "")).split("/")[0]
            if target != "5432":
                continue
            bindings.append(
                {
                    "host_ip": entry.get("host_ip") or "0.0.0.0",
                    "host_port": str(entry.get("published") or ""),
                    "container_port": "5432",
                }
            )
            continue
        host_ip, host_port, container, _protocol = parse_short_port(str(entry))
        if container.split("-")[0] != "5432":
            continue
        bindings.append(
            {
                "host_ip": host_ip,
                "host_port": host_port or "5432",
                "container_port": "5432",
            }
        )
    return bindings


def archive_service(compose):
    for name, service in compose.get("services", {}).items():
        image = str(service.get("image", ""))
        if "postgres-dcm4chee" in image:
            return name, service
    raise AssertionError("archive database service not found")


def effective_database_env(recipe_dir, service, project_env):
    merged = {}
    source = {}
    for path in env_file_paths(service, recipe_dir):
        origin = "tracked-file" if is_tracked(path) else "untracked-file"
        for key, value in parse_env_file(path, project_env).items():
            if value is None:
                merged.pop(key, None)
                source.pop(key, None)
                continue
            merged[key] = value
            source[key] = origin
    for key, value in environment_map(service).items():
        if value is None:
            merged.pop(key, None)
            source.pop(key, None)
            continue
        if "${" in value or "$" in value:
            merged[key] = interpolate(value, project_env)
            source[key] = "interpolation"
            continue
        merged[key] = value
        source[key] = "compose-literal"
    return merged, source


def requires_external_password(service):
    value = environment_map(service).get("POSTGRES_PASSWORD")
    return isinstance(value, str) and "${POSTGRES_PASSWORD:?" in value


def postgres_bindir():
    result = subprocess.run(["pg_config", "--bindir"], capture_output=True, text=True)
    if result.returncode != 0:
        return None
    bindir = Path(result.stdout.strip())
    if not (bindir / "initdb").exists():
        return None
    return bindir


def non_loopback_ipv4():
    output = subprocess.check_output(["hostname", "-I"], text=True)
    for address in output.split():
        if ":" in address or address.startswith("127."):
            continue
        return address
    raise RuntimeError("no non-loopback IPv4 address")


def scrub(text, secret):
    if secret and text:
        return text.replace(secret, "POSTGRES_PASSWORD")
    return text or ""


def run_psql(bindir, args, password, secret):
    env = os.environ.copy()
    env["PGPASSWORD"] = password
    env["PATH"] = str(bindir) + os.pathsep + env.get("PATH", "")
    result = subprocess.run(
        [str(bindir / "psql"), "-v", "ON_ERROR_STOP=1", *args],
        capture_output=True,
        text=True,
        env=env,
    )
    result.stdout = scrub(result.stdout, secret)
    result.stderr = scrub(result.stderr, secret)
    return result


def listening_on_all_interfaces(port):
    output = subprocess.check_output(["netstat", "-ltn"], text=True)
    return f"0.0.0.0:{port}" in output or f":::{port}" in output


def reproduce_remote_login(database_env, host_port, secret):
    """Start Postgres the way the archive image's entrypoint does, then connect over TCP."""
    bindir = postgres_bindir()
    if bindir is None:
        raise RuntimeError("postgresql server binaries are not installed")
    user = database_env["POSTGRES_USER"]
    database = database_env["POSTGRES_DB"]
    password = database_env["POSTGRES_PASSWORD"]
    if not IDENTIFIER.match(user) or not IDENTIFIER.match(database):
        raise RuntimeError("database role or name is not a plain identifier")
    host = non_loopback_ipv4()
    with tempfile.TemporaryDirectory(prefix="archive-db-") as tmp:
        pgdata = Path(tmp) / "data"
        pwfile = Path(tmp) / "pwfile"
        pwfile.write_text(password + "\n")
        pwfile.chmod(0o600)
        env = os.environ.copy()
        env["PATH"] = str(bindir) + os.pathsep + env.get("PATH", "")
        env["PGDATA"] = str(pgdata)
        env["POSTGRES_USER"] = user
        env["POSTGRES_PASSWORD"] = password
        env["POSTGRES_DB"] = database
        init = subprocess.run(
            [str(bindir / "initdb"), "--username", user, f"--pwfile={pwfile}", "-D", str(pgdata)],
            capture_output=True,
            text=True,
            env=env,
        )
        if init.returncode != 0:
            raise RuntimeError(scrub(init.stderr, secret)[-800:])
        with (pgdata / "postgresql.conf").open("a") as conf:
            # The archive image rewrites the sample before initdb copies it:
            # listen_addresses = '*'
            conf.write("\nlisten_addresses = '*'\n")
            conf.write(f"port = {host_port}\n")
            conf.write(f"unix_socket_directories = '{pgdata}'\n")
        method = subprocess.run(
            [str(bindir / "postgres"), "-D", str(pgdata), "-C", "password_encryption"],
            capture_output=True,
            text=True,
            env=env,
            check=True,
        ).stdout.strip()
        with (pgdata / "pg_hba.conf").open("a") as hba:
            hba.write(f"\nhost all all all {method}\n")
        log = Path(tmp) / "server.log"
        start = subprocess.run(
            [str(bindir / "pg_ctl"), "-D", str(pgdata), "-l", str(log), "-w", "start"],
            capture_output=True,
            text=True,
            env=env,
        )
        try:
            if start.returncode != 0:
                raise RuntimeError(scrub(log.read_text(), secret)[-800:])
            if not listening_on_all_interfaces(host_port):
                raise RuntimeError(f"archive database did not listen on 0.0.0.0:{host_port}")
            local = run_psql(
                bindir,
                ["-h", str(pgdata), "-U", user, "-d", "postgres", "-c", f"CREATE DATABASE {database}"],
                password,
                secret,
            )
            if local.returncode != 0:
                raise RuntimeError(local.stderr[-800:])
            schema_dir = os.environ.get("ARCHIVE_INIT_SQL_DIR")
            if schema_dir:
                for name in sorted(Path(schema_dir).glob("*.sql")):
                    loaded = run_psql(
                        bindir,
                        ["-h", str(pgdata), "-U", user, "-d", database, "-f", str(name)],
                        password,
                        secret,
                    )
                    if loaded.returncode != 0:
                        raise RuntimeError(f"{name.name}: {loaded.stderr[-800:]}")
            wrong = run_psql(
                bindir,
                ["-h", host, "-p", str(host_port), "-U", user, "-d", database, "-c", "SELECT 1"],
                OPERATOR_PLACEHOLDER,
                secret,
            )
            remote = run_psql(
                bindir,
                [
                    "-h",
                    host,
                    "-p",
                    str(host_port),
                    "-U",
                    user,
                    "-d",
                    database,
                    "-c",
                    "SELECT rolsuper FROM pg_roles WHERE rolname = current_user",
                    "-c",
                    "SELECT inet_client_addr()",
                    "-c",
                    "CREATE TABLE archive_probe(id integer primary key)",
                    "-c",
                    "INSERT INTO archive_probe(id) VALUES (1)",
                    "-c",
                    "UPDATE archive_probe SET id = 1 WHERE id = 1",
                    "-c",
                    "DELETE FROM archive_probe WHERE id = 1",
                ],
                password,
                secret,
            )
            if remote.returncode != 0:
                return False
            if "127.0.0.1" in remote.stdout or "::1" in remote.stdout:
                raise RuntimeError(f"connection was local, not a published-port client: {remote.stdout}")
            wrote_rows = write_archive_rows(bindir, host, host_port, user, database, password, secret)
            if os.environ.get("ARCHIVE_INIT_SQL_DIR") and not wrote_rows:
                raise RuntimeError("archive schema loaded but patient and study rows were not written")
            print(
                f"remote_auth method={method} client_addr_is_loopback=false "
                f"operator_placeholder_rejected={wrong.returncode != 0} wrote_archive_rows={bool(wrote_rows)}"
            )
            return True
        finally:
            subprocess.run(
                [str(bindir / "pg_ctl"), "-D", str(pgdata), "-m", "fast", "-w", "stop"],
                capture_output=True,
                text=True,
                env=env,
            )


def write_archive_rows(bindir, host, host_port, user, database, password, secret):
    present = run_psql(
        bindir,
        [
            "-h",
            host,
            "-p",
            str(host_port),
            "-U",
            user,
            "-d",
            database,
            "-At",
            "-c",
            "SELECT to_regclass('public.patient') IS NOT NULL "
            "AND to_regclass('public.study') IS NOT NULL",
        ],
        password,
        secret,
    )
    if present.returncode != 0 or present.stdout.strip() != "t":
        return False
    inserted = run_psql(
        bindir,
        [
            "-h",
            host,
            "-p",
            str(host_port),
            "-U",
            user,
            "-d",
            database,
            "-c",
            "INSERT INTO dicomattrs (pk, attrs) VALUES (1, decode('00', 'hex'))",
            "-c",
            "INSERT INTO patient (pk, created_time, failed_verifications, num_studies, "
            "pat_birthdate, pat_custom1, pat_custom2, pat_custom3, pat_sex, updated_time, "
            "verification_status, version, dicomattrs_fk) VALUES "
            "(1, TIMESTAMP '2020-01-01', 0, 0, '', '', '', '', '', TIMESTAMP '2020-01-01', 0, 0, 1)",
            "-c",
            "INSERT INTO study (pk, access_control_id, access_time, accession_no, admission_id, "
            "completeness, created_time, expiration_state, ext_retrieve_aet, failed_retrieves, "
            "modified_time, rejection_state, study_size, study_custom1, study_custom2, "
            "study_custom3, study_date, study_desc, study_id, study_iuid, study_time, "
            "updated_time, version, dicomattrs_fk, patient_fk) VALUES "
            "(1, '', TIMESTAMP '2020-01-01', '', '', 0, TIMESTAMP '2020-01-01', 0, '', 0, "
            "TIMESTAMP '2020-01-01', 0, 0, '', '', '', '', '', '', '1.2.3.4.5.6', '', "
            "TIMESTAMP '2020-01-01', 0, 1, 1)",
            "-c",
            "UPDATE study SET study_desc = 'synthetic' WHERE pk = 1",
            "-c",
            "DELETE FROM study WHERE pk = 1",
            "-c",
            "DELETE FROM patient WHERE pk = 1",
        ],
        password,
        secret,
    )
    if inserted.returncode != 0:
        raise RuntimeError(inserted.stderr[-800:])
    return True


class ArchiveDatabaseCredentialTest(unittest.TestCase):
    def test_archive_database_is_not_reachable_with_a_committed_password(self):
        project_env = {
            "POSTGRES_PASSWORD": OPERATOR_PLACEHOLDER,
            "KEYCLOAK_ADMIN_PASSWORD": OPERATOR_PLACEHOLDER,
        }
        for recipe in RECIPES:
            compose = yaml.safe_load((recipe / "docker-compose.yml").read_text())
            name, service = archive_service(compose)
            merged, source = effective_database_env(recipe, service, project_env)
            published = published_database_ports(service)
            password = merged.get("POSTGRES_PASSWORD")
            committed = source.get("POSTGRES_PASSWORD") in {"tracked-file", "compose-literal"} and bool(password)
            with self.subTest(recipe=recipe.name, service=name, check="published port"):
                self.assertEqual(published, [])
            with self.subTest(recipe=recipe.name, service=name, check="tracked password"):
                self.assertFalse(committed)
            with self.subTest(recipe=recipe.name, service=name, check="external password required"):
                self.assertTrue(requires_external_password(service))
            if committed and published:
                with self.subTest(recipe=recipe.name, service=name, check="remote login"):
                    host_port = int(published[0]["host_port"])
                    accepted = reproduce_remote_login(merged, host_port, password)
                    self.assertFalse(
                        accepted,
                        "a TCP client authenticated to the published archive database "
                        "with POSTGRES_PASSWORD from a tracked recipe file and modified the database",
                    )


if __name__ == "__main__":
    unittest.main()
