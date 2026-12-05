#!/usr/bin/env python3
"""Authorization tests for the Keycloak image-archive nginx recipe.

The assertions are the behavior required once the archive proxy is fixed.
They fail while an unauthenticated client can still reach the archive.

Run:
  python3 platform/app/.recipes/Nginx-Dcm4chee-Keycloak/tests/test_archive_proxy_authorization.py
"""

import http.server
import shutil
import socket
import ssl
import subprocess
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

RECIPE = Path(__file__).resolve().parents[1]
NGINX_CONF = RECIPE / "config" / "nginx.conf"
COMPOSE = RECIPE / "docker-compose.yml"

# Stand-in for a session cookie oauth2-proxy would have issued. Not a secret.
SESSION_COOKIE = "oauth2_proxy_session=placeholder"

# Container ports of the archive HTTP listeners nginx proxies to.
ARCHIVE_HTTP_PORTS = {"8080", "8443"}
LOOPBACK = {"127.0.0.1", "::1", "localhost"}


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class RecordingHandler(http.server.BaseHTTPRequestHandler):
    def _read_body(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length:
            self.rfile.read(length)

    def _dispatch(self):
        self._read_body()
        if self.server.role == "oauth":
            self._oauth()
            return
        test_id = self.headers.get("X-Test-Id")
        with self.server.lock:
            self.server.seen.append((test_id, self.command, self.path))
        # Unsecured dcm4chee-arc (image tag without -secure) does not install
        # the Keycloak adapter, so KeycloakContext.isSecured() is false and
        # validateAcceptedUserRoles does not reject the call.
        body = b'{"archive":"accepted"}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _oauth(self):
        cookie = self.headers.get("Cookie") or ""
        if self.path.split("?", 1)[0].rstrip("/") == "/oauth2/auth" and SESSION_COOKIE in cookie:
            self.send_response(202)
        else:
            self.send_response(401)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self._dispatch()

    def do_POST(self):
        self._dispatch()

    def do_DELETE(self):
        self._dispatch()

    def do_PUT(self):
        self._dispatch()

    def log_message(self, fmt, *args):
        return


def serve(role):
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), RecordingHandler)
    httpd.role = role
    httpd.seen = []
    httpd.lock = threading.Lock()
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd


def render_nginx_conf(https_port, oauth_port, archive_port, cert, key, log_dir):
    text = NGINX_CONF.read_text()
    text = text.replace(
        "error_log /var/logs/nginx/error.log debug;",
        f"error_log {log_dir}/error.log info;",
    )
    text = text.replace("pid /var/run/nginx.pid;", f"pid {log_dir}/nginx.pid;")
    text = text.replace("listen 443 ssl;", f"listen 127.0.0.1:{https_port} ssl;")
    text = text.replace("listen 80;", f"listen 127.0.0.1:{free_port()};")
    text = text.replace(
        "ssl_certificate /etc/letsencrypt/live/YOUR_DOMAIN/fullchain.pem;",
        f"ssl_certificate {cert};",
    )
    text = text.replace(
        "ssl_certificate_key /etc/letsencrypt/live/YOUR_DOMAIN/privkey.pem;",
        f"ssl_certificate_key {key};",
    )
    text = text.replace("http://arc:8080", f"http://127.0.0.1:{archive_port}")
    text = text.replace("http://localhost:4180", f"http://127.0.0.1:{oauth_port}")
    # The Keycloak admin proxy is not the archive path under test. nginx
    # resolves upstream names at startup, so point it at loopback.
    text = text.replace("http://keycloak:8080", "http://127.0.0.1:9")
    insert = (
        "    access_log %s/access.log;\n"
        "    client_body_temp_path %s/client_body;\n"
        "    proxy_temp_path %s/proxy;\n"
        "    fastcgi_temp_path %s/fastcgi;\n"
        "    uwsgi_temp_path %s/uwsgi;\n"
        "    scgi_temp_path %s/scgi;\n"
    ) % (log_dir, log_dir, log_dir, log_dir, log_dir, log_dir)
    text = text.replace("http {\n", "http {\n" + insert, 1)
    return text


def make_cert(directory):
    cert = directory / "cert.pem"
    key = directory / "key.pem"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-nodes",
            "-newkey",
            "rsa:2048",
            "-keyout",
            str(key),
            "-out",
            str(cert),
            "-days",
            "1",
            "-subj",
            "/CN=localhost",
        ],
        check=True,
        capture_output=True,
    )
    return cert, key


def service_block(text, name):
    lines = text.splitlines()
    start = None
    for index, line in enumerate(lines):
        if line == f"  {name}:":
            start = index
            break
    if start is None:
        raise AssertionError(f"service {name} not found")
    block = []
    for line in lines[start + 1 :]:
        if line.startswith("  ") and not line.startswith("   ") and line.endswith(":"):
            break
        block.append(line)
    return block


def published_port(spec):
    value = spec.strip().strip("\"'")
    if not value or value.startswith("#"):
        return None
    parts = value.split(":")
    if len(parts) == 1:
        host_ip, container = None, parts[0]
    elif len(parts) == 2:
        host_ip, container = None, parts[1]
    elif len(parts) >= 3:
        host_ip, container = parts[0], parts[-1]
    else:
        return None
    container = container.split("/")[0]
    return host_ip, container


class ArchiveProxyAuthorizationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if shutil.which("nginx") is None:
            raise unittest.SkipTest("nginx is not installed")
        cls.tmp = Path(tempfile.mkdtemp(prefix="archive-proxy-auth-"))
        for name in ("client_body", "proxy", "fastcgi", "uwsgi", "scgi"):
            (cls.tmp / name).mkdir()
        cls.oauth = serve("oauth")
        cls.archive = serve("archive")
        cert, key = make_cert(cls.tmp)
        cls.https_port = free_port()
        conf = render_nginx_conf(
            cls.https_port,
            cls.oauth.server_address[1],
            cls.archive.server_address[1],
            cert,
            key,
            cls.tmp,
        )
        conf_path = cls.tmp / "nginx.conf"
        conf_path.write_text(conf)
        cls.nginx = subprocess.Popen(
            ["nginx", "-p", str(cls.tmp), "-c", str(conf_path), "-g", "daemon off;"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        cls._wait_until_listening()

    @classmethod
    def _wait_until_listening(cls):
        import time

        end = time.time() + 5
        while time.time() < end:
            if cls.nginx.poll() is not None:
                err = cls.nginx.stderr.read().decode()
                log = (cls.tmp / "error.log").read_text() if (cls.tmp / "error.log").exists() else ""
                raise RuntimeError(f"nginx exited\n{err}\n{log}")
            try:
                with socket.create_connection(("127.0.0.1", cls.https_port), timeout=0.2):
                    return
            except OSError:
                time.sleep(0.05)
        err = b""
        if cls.nginx.stderr:
            cls.nginx.kill()
            err = cls.nginx.stderr.read()
        log = (cls.tmp / "error.log").read_text() if (cls.tmp / "error.log").exists() else ""
        raise RuntimeError(f"nginx did not listen\n{err.decode()}\n{log}")

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "nginx", None) and cls.nginx.poll() is None:
            cls.nginx.terminate()
            try:
                cls.nginx.wait(timeout=3)
            except subprocess.TimeoutExpired:
                cls.nginx.kill()
        if getattr(cls, "oauth", None):
            cls.oauth.shutdown()
        if getattr(cls, "archive", None):
            cls.archive.shutdown()
        if getattr(cls, "tmp", None):
            shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self):
        with self.archive.lock:
            self.archive.seen.clear()

    def request(self, method, path, cookie=False, body=None, content_type=None):
        test_id = f"{method}-{path}-{cookie}-{threading.get_ident()}"
        headers = {"X-Test-Id": test_id}
        if cookie:
            headers["Cookie"] = SESSION_COOKIE
        data = body
        if data is not None and "Content-Length" not in headers:
            headers["Content-Length"] = str(len(data))
        if content_type:
            headers["Content-Type"] = content_type
        req = urllib.request.Request(
            f"https://127.0.0.1:{self.https_port}{path}",
            data=data,
            headers=headers,
            method=method,
        )
        context = ssl._create_unverified_context()
        try:
            with urllib.request.urlopen(req, context=context, timeout=5) as response:
                status = response.status
                payload = response.read()
        except urllib.error.HTTPError as error:
            status = error.code
            payload = error.read()
        with self.archive.lock:
            reached = [hit for hit in self.archive.seen if hit[0] == test_id]
        return status, payload, reached

    def assert_not_forwarded(self, method, path, body=None, content_type=None):
        status, payload, reached = self.request(
            method, path, cookie=False, body=body, content_type=content_type
        )
        self.assertEqual(
            reached,
            [],
            f"{method} {path} was proxied to the archive without a session: {reached}",
        )
        self.assertIn(
            status,
            (401, 403),
            f"{method} {path} returned {status} {payload!r} without a session",
        )

    def assert_forwarded_when_logged_in(self, method, path, body=None, content_type=None):
        status, payload, reached = self.request(
            method, path, cookie=True, body=body, content_type=content_type
        )
        self.assertTrue(
            reached,
            f"logged-in {method} {path} did not reach the archive (status {status})",
        )
        self.assertEqual(status, 200, payload)

    def test_protected_pacs_prefix_rejects_anonymous_and_rewrites_when_logged_in(self):
        self.assert_not_forwarded("GET", "/pacs/studies")
        status, payload, reached = self.request("GET", "/pacs/studies", cookie=True)
        self.assertEqual(status, 200, payload)
        self.assertEqual(
            reached,
            [(reached[0][0], "GET", "/dcm4chee-arc/aets/DCM4CHEE/rs/studies")],
        )

    def test_admin_ui_prefix_rejects_anonymous(self):
        status, payload, reached = self.request("GET", "/dcm4chee-arc/ui2/")
        self.assertEqual(reached, [], payload)
        self.assertIn(status, (301, 302, 401, 403))

    def test_anonymous_qido_wado_and_stow_do_not_reach_archive(self):
        stow = b"--bound\r\nContent-Type: application/dicom\r\n\r\nsynthetic\r\n--bound--\r\n"
        cases = [
            ("GET", "/dcm4chee-arc/aets/DCM4CHEE/rs/studies", None, None),
            ("GET", "/dcm4chee-arc/aets/DCM4CHEE/rs/studies?limit=1", None, None),
            ("GET", "/dcm4chee-arc/aets/DCM4CHEE/rs/patients", None, None),
            ("GET", "/dcm4chee-arc/aets/DCM4CHEE/rs/series", None, None),
            ("GET", "/dcm4chee-arc/aets/DCM4CHEE/rs/studies/count", None, None),
            ("GET", "/dcm4chee-arc/aets/DCM4CHEE/rs/studies/size", None, None),
            (
                "GET",
                "/dcm4chee-arc/aets/DCM4CHEE/rs/studies/1.2.3/series/1.2.4/instances/1.2.5/metadata",
                None,
                None,
            ),
            (
                "GET",
                "/dcm4chee-arc/aets/DCM4CHEE/rs/studies/1.2.3/series/1.2.4/instances/1.2.5/frames/1",
                None,
                None,
            ),
            (
                "GET",
                "/dcm4chee-arc/aets/DCM4CHEE/wado?requestType=WADO&studyUID=1.2.3&seriesUID=1.2.4&objectUID=1.2.5",
                None,
                None,
            ),
            ("GET", "/dcm4chee-arc/aets/AS_RECEIVED/rs/studies", None, None),
            ("GET", "/dcm4chee-arc/aets/IOCM_QUALITY/rs/studies", None, None),
            (
                "POST",
                "/dcm4chee-arc/aets/DCM4CHEE/rs/studies",
                stow,
                'multipart/related; type="application/dicom"; boundary=bound',
            ),
            ("DELETE", "/dcm4chee-arc/aets/DCM4CHEE/rs/studies/1.2.3", None, None),
        ]
        for method, path, body, content_type in cases:
            with self.subTest(method=method, path=path):
                self.assert_not_forwarded(method, path, body, content_type)

    def test_logged_in_calls_to_the_same_archive_paths_are_proxied(self):
        stow = b"--bound\r\nContent-Type: application/dicom\r\n\r\nsynthetic\r\n--bound--\r\n"
        cases = [
            ("GET", "/dcm4chee-arc/aets/DCM4CHEE/rs/studies", None, None),
            (
                "GET",
                "/dcm4chee-arc/aets/DCM4CHEE/wado?requestType=WADO&studyUID=1.2.3&seriesUID=1.2.4&objectUID=1.2.5",
                None,
                None,
            ),
            ("GET", "/dcm4chee-arc/aets/AS_RECEIVED/rs/studies", None, None),
            (
                "POST",
                "/dcm4chee-arc/aets/DCM4CHEE/rs/studies",
                stow,
                'multipart/related; type="application/dicom"; boundary=bound',
            ),
            ("DELETE", "/dcm4chee-arc/aets/DCM4CHEE/rs/studies/1.2.3", None, None),
        ]
        for method, path, body, content_type in cases:
            with self.subTest(method=method, path=path):
                self.assert_forwarded_when_logged_in(method, path, body, content_type)

    def test_archive_http_ports_are_not_published_off_loopback(self):
        block = service_block(COMPOSE.read_text(), "arc")
        in_ports = False
        exposed = []
        for line in block:
            stripped = line.strip()
            if stripped.startswith("ports:"):
                in_ports = True
                continue
            if in_ports and stripped and not stripped.startswith("-"):
                if not line.startswith("      ") and not stripped.startswith("-"):
                    in_ports = False
            if not in_ports or not stripped.startswith("-"):
                continue
            parsed = published_port(stripped[1:])
            if parsed is None:
                continue
            host_ip, container = parsed
            if container in ARCHIVE_HTTP_PORTS and host_ip not in LOOPBACK:
                exposed.append(stripped)
        self.assertEqual(
            exposed,
            [],
            "archive HTTP listeners are published on the host: " + ", ".join(exposed),
        )


if __name__ == "__main__":
    unittest.main()
