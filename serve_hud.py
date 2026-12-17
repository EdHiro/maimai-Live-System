"""Serve the local broadcast HUD and open it in the default browser."""

import argparse
import errno
import http.client
import socket
import sys
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = 8765


class HudHandler(SimpleHTTPRequestHandler):
    # Keep local code in sync on reload, including scripts loaded by workers.
    # Images and other large assets can still use the browser cache.
    def end_headers(self):
        path = self.path.partition("?")[0]
        if path.endswith(("/", ".html", ".js", ".css")):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()


class LocalServer(ThreadingHTTPServer):
    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.allow_reuse_address = False
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def serving_hud(port):
    page = (ROOT / "index.html").read_bytes()
    conn = http.client.HTTPConnection(HOST, port, timeout=1)
    try:
        conn.request("GET", "/index.html")
        response = conn.getresponse()
        return response.status == 200 and response.read(len(page) + 1) == page
    except (OSError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-browser", action="store_true", help="only serve the HUD")
    args = parser.parse_args()
    handler = partial(HudHandler, directory=str(ROOT))
    revision = (ROOT / "index.html").stat().st_mtime_ns
    for port in range(PORT, PORT+10):
        url = f"http://{HOST}:{port}/index.html?v={revision}"
        try:
            server = LocalServer((HOST, port), handler)
            break
        except OSError as exc:
            if exc.errno != errno.EADDRINUSE and getattr(exc, "winerror", None) not in (10048, 10013):
                print(f"Cannot start HUD at {url}. {exc}", file=sys.stderr)
                return 1
            if serving_hud(port):
                print(f"HUD already running at {url}", flush=True)
                if not args.no_browser:
                    webbrowser.open(url)
                return 0
    else:
        print("No available local port in 8765-8774.", file=sys.stderr)
        return 1

    with server:
        print(f"HUD: {url}\nPress Ctrl+C to stop.", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
