"""One-use, short-lived handoff of a specific approved seat group to Chrome."""
import json
import re
import secrets
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlsplit


PORT = 48763


class PlanRequest(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Don't log one-time URLs.

    def do_POST(self):
        server = self.server
        if (self.headers.get("Host") != f"127.0.0.1:{PORT}"
                or not re.fullmatch(r"chrome-extension://[a-p]{32}", self.headers.get("Origin", ""))
                or not secrets.compare_digest(self.path, server.endpoint)
                or server.claimed or time.monotonic() >= server.deadline):
            self.send_error(403)
            return
        server.claimed = True
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(server.payload)))
        self.end_headers()
        self.wfile.write(server.payload)


class Approval(HTTPServer):
    allow_reuse_address = False

    def __init__(self, link, film, show, block):
        if not re.fullmatch(r"https://starcineplex\.com/shows/[A-Za-z0-9-]+/seats", link):
            raise ValueError("Unexpected seat map address")
        super().__init__(("127.0.0.1", PORT), PlanRequest)
        nonce = secrets.token_hex(24)
        self.url = link + "#ticket-desk=" + nonce
        self.endpoint = "/approve/" + nonce + urlsplit(link).path
        self.claimed = False
        self.timeout = 0.4
        self.deadline = time.monotonic() + 40
        self.payload = json.dumps({
            "path": urlsplit(link).path, "title": film.title, "branch": show.branch,
            "day": show.day, "time": show.clock, "expires": int(time.time()*1000) + 90000,
            "seats": [dict(code=s.code, category=s.category, price=s.price, column=s.column)
                      for s in block],
        }).encode()

    def get_request(self):
        conn, addr = super().get_request()
        conn.settimeout(1)
        return conn, addr

    def wait_for_extension(self):
        while not self.claimed and time.monotonic() < self.deadline:
            self.handle_request()
        return self.claimed
