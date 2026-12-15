#!/usr/bin/env python3
"""HTTP/2 connection flow-control window must not pass the protocol cap.

The viewer images serve TLS with `listen ... http2` when SSL_PORT is set.
nginx 1.27 refunds queued DATA frames back onto the connection window without
counting those frames in the WINDOW_UPDATE check, so a client can drive
send_window past 2^31-1. A fixed nginx rejects that update. A deployment that
does not speak HTTP/2 is not on this path.

This fails while that window can be pushed past the cap.

    python3 pacs-ai/docker/nginx/test_http2_flow_window.py

Needs sudo to chroot the nginx image named by the Dockerfiles.
"""

from __future__ import annotations

import json
import os
import shutil
import socket
import ssl
import struct
import subprocess
import tarfile
import tempfile
import time
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
MAX_WINDOW = (1 << 31) - 1
GRANT = 4 * 1024 * 1024
FILE_SIZE = 8 * 1024 * 1024
HEADERS = bytes.fromhex("82448662334cbc66ab874186a0e41d139d09")
PREFACE = b"PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n"
DOCKERFILES = {
    "viewer": REPO / "Dockerfile",
    "pacs-ai": REPO / "pacs-ai" / "docker" / "Dockerfile.pacs-ai",
}


def frame(payload: bytes, typ: int, flags: int, sid: int) -> bytes:
    return (
        len(payload).to_bytes(3, "big")
        + bytes((typ, flags))
        + (sid & 0x7FFFFFFF).to_bytes(4, "big")
        + payload
    )


def final_nginx_image(dockerfile: Path) -> str:
    image = None
    for raw in dockerfile.read_text().splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line.lower().startswith("from "):
            continue
        name = line.split()[1]
        if "nginx" in name.lower():
            image = name
    if image is None:
        raise SystemExit(f"no nginx image in {dockerfile}")
    return image


def registry_token(repo: str) -> str:
    url = (
        "https://auth.docker.io/token?service=registry.docker.io&scope=repository:"
        + repo
        + ":pull"
    )
    with urllib.request.urlopen(url) as response:
        return json.load(response)["token"]


def registry_json(repo: str, url: str, token: str, accept: str) -> dict:
    request = urllib.request.Request(
        url, headers={"Authorization": "Bearer " + token, "Accept": accept}
    )
    with urllib.request.urlopen(request) as response:
        return json.load(response)


def extract_image(image: str, dest: Path) -> None:
    host, _, name = image.partition("/")
    if not name or "." not in host:
        name = image
    repo, tag = name.rsplit(":", 1)
    token = registry_token(repo)
    index = registry_json(
        repo,
        f"https://registry-1.docker.io/v2/{repo}/manifests/{tag}",
        token,
        "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json",
    )
    manifest = index
    if "manifests" in index:
        digest = next(
            item["digest"]
            for item in index["manifests"]
            if item.get("platform", {}).get("architecture") == "amd64"
            and item.get("platform", {}).get("os") == "linux"
        )
        manifest = registry_json(
            repo,
            f"https://registry-1.docker.io/v2/{repo}/manifests/{digest}",
            token,
            "application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json",
        )
    dest.mkdir(parents=True, exist_ok=True)
    for layer in manifest["layers"]:
        blob = dest / "layer.tgz"
        subprocess.check_call(
            [
                "curl",
                "-fsSL",
                "-H",
                "Authorization: Bearer " + token,
                "-o",
                str(blob),
                f"https://registry-1.docker.io/v2/{repo}/blobs/{layer['digest']}",
            ]
        )
        with tarfile.open(blob, "r:gz") as archive:
            # Image layers hold absolute symlinks (bin/arch -> /bin/busybox) that the
            # chroot needs; Python 3.14 rejects them by default. The layers come from the
            # official nginx image named in the Dockerfiles.
            if hasattr(tarfile, "tar_filter"):
                archive.extractall(dest, filter="fully_trusted")
            else:
                archive.extractall(dest)
        blob.unlink()


def openssl_cert(root: Path) -> None:
    cert_dir = root / "etc/ssl/certs"
    key_dir = root / "etc/ssl/private"
    cert_dir.mkdir(parents=True, exist_ok=True)
    key_dir.mkdir(parents=True, exist_ok=True)
    subprocess.check_call(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-keyout",
            str(key_dir / "ssl-private-key.key"),
            "-out",
            str(cert_dir / "ssl-certificate.crt"),
            "-days",
            "1",
            "-nodes",
            "-subj",
            "/CN=localhost",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def install_tree(root: Path, variant: str) -> None:
    src = root / "usr/src"
    if src.exists():
        shutil.rmtree(src)
    shutil.copytree(REPO / ".docker" / "Viewer-v3.x", src)
    if variant == "pacs-ai":
        overlay = REPO / "pacs-ai" / "docker" / "nginx"
        for path in overlay.iterdir():
            if path.is_file():
                shutil.copy(path, src / path.name)
    os.chmod(src / "entrypoint.sh", 0o755)
    html = root / "usr/share/nginx/html"
    subprocess.check_call(["sudo", "mkdir", "-p", str(html)])
    subprocess.check_call(
        [
            "sudo",
            "dd",
            "if=/dev/zero",
            f"of={html / 'big.bin'}",
            "bs=1048576",
            "count=8",
            "status=none",
        ]
    )
    subprocess.run(["sudo", "tee", str(html / "index.html")], input="ok\n", text=True, stdout=subprocess.DEVNULL, check=True)
    log_dir = root / "var/log/nginx"
    subprocess.check_call(["sudo", "mkdir", "-p", str(log_dir)])
    for name in ("access.log", "error.log"):
        path = log_dir / name
        subprocess.check_call(["sudo", "rm", "-f", str(path)])
        subprocess.check_call(["sudo", "touch", str(path)])
    conf = (root / "etc/nginx/nginx.conf").read_text()
    conf = conf.replace("worker_processes  auto;", "worker_processes 1;")
    conf = conf.replace(
        "error_log  /var/log/nginx/error.log notice;",
        "error_log  /var/log/nginx/error.log info;",
    )
    (root / "etc/nginx/nginx.conf").write_text(conf)
    subprocess.check_call(["sudo", "chown", "-R", "101:101", str(html), str(log_dir)])


def start_nginx(root: Path, ssl_port: str | None, port: str) -> subprocess.Popen:
    env = ["SSL_PORT=" + ssl_port, "PORT=" + port, "PUBLIC_URL=/"] if ssl_port else [
        "PORT=" + port,
        "PUBLIC_URL=/",
    ]
    # Drop SSL_PORT entirely for the cleartext branch of entrypoint.sh.
    if not ssl_port:
        env = ["PORT=" + port, "PUBLIC_URL=/"]
    return subprocess.Popen(
        [
            "sudo",
            "chroot",
            str(root),
            "/usr/bin/env",
            *env,
            "/usr/src/entrypoint.sh",
            "/usr/sbin/nginx",
            "-g",
            "daemon off;",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )


def wait_port(port: int, proc: subprocess.Popen) -> None:
    deadline = time.time() + 10
    while time.time() < deadline:
        if proc.poll() is not None:
            err = proc.stderr.read().decode(errors="replace") if proc.stderr else ""
            raise RuntimeError(f"nginx exited {proc.returncode}: {err}")
        try:
            with socket.create_connection(("127.0.0.1", port), 0.2):
                return
        except OSError:
            time.sleep(0.05)
    raise RuntimeError(f"nginx did not listen on {port}")


def stop_nginx(root: Path, proc: subprocess.Popen | None) -> None:
    subprocess.run(
        ["sudo", "chroot", str(root), "/usr/sbin/nginx", "-s", "stop"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if proc is not None and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


def tls_socket(port: int) -> ssl.SSLSocket:
    raw = socket.socket()
    raw.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    raw.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4096)
    raw.settimeout(5)
    raw.connect(("127.0.0.1", port))
    context = ssl.create_default_context()
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    context.set_alpn_protocols(["h2"])
    tls = context.wrap_socket(raw, server_hostname="localhost")
    return tls


def read_available(sock: socket.socket, timeout: float = 0.3) -> tuple[bytes, bool]:
    sock.settimeout(timeout)
    data = b""
    closed = False
    try:
        while len(data) < 8_000_000:
            chunk = sock.recv(65535)
            if not chunk:
                closed = True
                break
            data += chunk
    except (socket.timeout, TimeoutError):
        pass
    except (ConnectionResetError, ssl.SSLError, OSError):
        closed = True
    return data, closed


def goaway_flow_control(data: bytes) -> bool:
    offset = 0
    while offset + 9 <= len(data):
        length = int.from_bytes(data[offset : offset + 3], "big")
        typ = data[offset + 3]
        if offset + 9 + length > len(data):
            break
        if typ == 0x7 and length >= 8:
            code = int.from_bytes(data[offset + 13 : offset + 17], "big")
            if code == 0x3:
                return True
        offset += 9 + length
    return False


def flow_control_rejected(data: bytes) -> bool:
    # A dropped connection without GOAWAY/FLOW_CONTROL_ERROR is a worker abort,
    # which is the failure this test is looking for, not a clean rejection.
    return goaway_flow_control(data)


def open_stalled(port: int) -> ssl.SSLSocket:
    tls = tls_socket(port)
    if tls.selected_alpn_protocol() != "h2":
        raise RuntimeError("ALPN did not select h2")
    payload = PREFACE + frame(struct.pack(">HI", 0x4, GRANT), 0x4, 0, 0)
    payload += frame(GRANT.to_bytes(4, "big"), 0x8, 0, 0)
    payload += frame(HEADERS, 0x1, 0x5, 1)
    tls.sendall(payload)
    # Long enough for nginx to fill the socket and leave DATA frames queued.
    time.sleep(0.3)
    return tls


def log_text(log_path: Path) -> str:
    return subprocess.check_output(["sudo", "cat", str(log_path)], text=True, errors="replace")


def update_rejected(
    port: int,
    log_path: Path,
    increment: int,
    rst: bool = False,
    probe: int | None = None,
) -> bool:
    subprocess.check_call(["sudo", "truncate", "-s", "0", str(log_path)])
    tls = open_stalled(port)
    try:
        tls.sendall(frame(increment.to_bytes(4, "big"), 0x8, 0, 0))
        time.sleep(0.1)
        if rst:
            tls.sendall(frame((0x8).to_bytes(4, "big"), 0x3, 0, 1))
            time.sleep(0.1)
        if probe is not None:
            tls.sendall(frame(probe.to_bytes(4, "big"), 0x8, 0, 0))
            time.sleep(0.1)
        # Read so a GOAWAY behind the stalled response is not left unread, but
        # the rejection signal is nginx's own flow-control log line. The bytes
        # often omit that GOAWAY when the worker closes the socket.
        read_available(tls)
    finally:
        tls.close()
    text = log_text(log_path)
    if "exited on signal" in text:
        return False
    return "violated connection flow control" in text


def largest_accepted_increment(port: int, log_path: Path) -> int:
    low = 1
    high = MAX_WINDOW
    best = 0
    while low <= high:
        mid = (low + high) // 2
        if update_rejected(port, log_path, mid):
            high = mid - 1
        else:
            best = mid
            low = mid + 1
    return best


def window_passes_cap(port: int, log_path: Path) -> bool:
    """True when a client can raise the window by the full remaining cap and,
    after the stalled stream is cancelled, raise it again."""
    allowed = largest_accepted_increment(port, log_path)
    if allowed <= 0:
        raise RuntimeError("server rejected every WINDOW_UPDATE")
    untouched = MAX_WINDOW - (65535 + GRANT)
    if abs(allowed - untouched) < 50000:
        raise RuntimeError(
            "response body was not queued before the window probe "
            f"(accepted increment {allowed})"
        )
    # Same increment, then cancel so unsent frames are refunded, then +1.
    over = not update_rejected(port, log_path, allowed, rst=True, probe=1)
    print(f"  largest accepted increment {allowed}, refund then +1 accepted {over}")
    return over


def rendered_listen(root: Path) -> str:
    return (root / "etc/nginx/conf.d/default.conf").read_text()


def cleartext_does_not_speak_h2(root: Path) -> None:
    port = 18080
    proc = start_nginx(root, None, str(port))
    try:
        wait_port(port, proc)
        conf = rendered_listen(root)
        if "http2" in conf:
            raise AssertionError("cleartext entrypoint rendered an HTTP/2 listener:\n" + conf)
        sock = socket.create_connection(("127.0.0.1", port), 5)
        sock.sendall(PREFACE)
        data, _closed = read_available(sock, 1.0)
        sock.close()
        if data.startswith(PREFACE) or (len(data) >= 4 and data[3:4] == b"\x04" and not data.startswith(b"HTTP/")):
            raise AssertionError(f"cleartext listener answered HTTP/2: {data[:40]!r}")
    finally:
        stop_nginx(root, proc)


def ssl_listener_is_safe(root: Path, port: int) -> None:
    proc = start_nginx(root, str(port), "8080")
    try:
        wait_port(port, proc)
        conf = rendered_listen(root)
        print("  listen lines:", [line.strip() for line in conf.splitlines() if "listen" in line])
        if "http2" not in conf:
            tls = tls_socket(port)
            alpn = tls.selected_alpn_protocol()
            tls.close()
            if alpn == "h2":
                raise AssertionError("HTTP/2 negotiated without an http2 listen parameter")
            return
        if window_passes_cap(port, root / "var/log/nginx/error.log"):
            raise AssertionError(
                "HTTP/2 client pushed the connection flow-control window past "
                f"2^31-1 using {conf.splitlines()[0:6]}"
            )
        log = (root / "var/log/nginx/error.log").read_text(errors="replace")
        if "exited on signal" in log:
            raise AssertionError("nginx worker died while handling HTTP/2 flow control")
    finally:
        stop_nginx(root, proc)


def main() -> None:
    images = {name: final_nginx_image(path) for name, path in DOCKERFILES.items()}
    print("images", images)
    image = images["viewer"]
    if any(other != image for other in images.values()):
        raise SystemExit(f"nginx images differ: {images}")
    work = Path(tempfile.mkdtemp(prefix="nginx-h2-"))
    # mkdtemp creates the directory 0700; nginx's unprivileged worker (uid 101)
    # must be able to traverse the chroot root.
    work.chmod(0o755)
    try:
        print("extracting", image)
        extract_image(image, work)
        openssl_cert(work)
        for variant, port in (("viewer", 18443), ("pacs-ai", 18444)):
            print("variant", variant)
            install_tree(work, variant)
            if variant == "viewer":
                cleartext_does_not_speak_h2(work)
                print("cleartext does not speak HTTP/2")
            ssl_listener_is_safe(work, port)
            print(variant, "ssl listener rejected the over-cap window")
    finally:
        subprocess.run(
            ["sudo", "chroot", str(work), "/usr/sbin/nginx", "-s", "stop"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
