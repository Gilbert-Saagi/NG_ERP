"""Small, dependency-free web server and SQLite API for B-records.

Run from the repository root with ``python -m backend.server``.
"""

from __future__ import annotations

import json
import mimetypes
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

from backend.records import (
    delete_app_storage,
    get_active_batch,
    get_app_storage,
    initialize_database,
    save_active_batch,
    save_app_storage,
)

ROOT = Path(__file__).resolve().parent.parent
HTML_PATH = ROOT / "frontend" / "batches" / "broilers" / "index.html"
STATIC_ROOT = ROOT / "frontend"


class BRecordsHandler(BaseHTTPRequestHandler):
    server_version = "BRecordsERP/1.0"

    def send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.add_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path == "/api/health":
            self.send_json(200, {"ok": True, "service": "B-records ERP"})
            return
        if path == "/api/batch":
            self.send_json(200, {"batch": get_active_batch()})
            return
        if path == "/api/storage":
            self.send_json(200, {"items": get_app_storage()})
            return
        if path == "/" or path == "/B-records.html":
            self.serve_file(HTML_PATH)
            return
        if path.startswith("/static/"):
            relative = Path(unquote(path[len("/static/") :]))
            target = (STATIC_ROOT / relative).resolve()
            if not target.is_relative_to(STATIC_ROOT.resolve()):
                self.send_error(403)
                return
            self.serve_file(target)
            return
        self.send_error(404)

    def do_PUT(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path not in {"/api/batch", "/api/storage"}:
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 5_000_000:
                self.send_json(413, {"error": "Batch payload is empty or too large."})
                return
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                self.send_json(400, {"error": "Request body must be a JSON object."})
                return
            if path == "/api/batch":
                batch_type = payload.get("type")
                state = payload.get("state")
                if batch_type not in {"broiler", "layer"} or not isinstance(state, dict):
                    self.send_json(400, {"error": "A valid batch type and state are required."})
                    return
                save_active_batch(batch_type, state)
            else:
                items = payload.get("items")
                if not isinstance(items, dict) or len(items) > 500:
                    self.send_json(400, {"error": "Storage items must be an object with at most 500 entries."})
                    return
                clean_items = {str(key): str(value) for key, value in items.items()}
                if any(not key.startswith("bRecords.") for key in clean_items):
                    self.send_json(400, {"error": "Only B-records storage keys may be saved."})
                    return
                save_app_storage(clean_items)
            self.send_json(200, {"ok": True})
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.send_json(400, {"error": "Request body must be valid JSON."})

    def do_DELETE(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        if parsed.path != "/api/storage":
            self.send_error(404)
            return
        from urllib.parse import parse_qs

        key = parse_qs(parsed.query).get("key", [""])[0]
        if not key.startswith("bRecords."):
            self.send_json(400, {"error": "A valid B-records storage key is required."})
            return
        delete_app_storage(key)
        self.send_json(200, {"ok": True})

    def add_cors_headers(self) -> None:
        origin = self.headers.get("Origin", "")
        allowed = {item.strip().rstrip("/") for item in os.environ.get("FRONTEND_ORIGINS", "").split(",") if item.strip()}
        if origin.rstrip("/") in allowed:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, PUT, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.add_cors_headers()
        self.end_headers()

    def serve_file(self, path: Path) -> None:
        try:
            body = path.read_bytes()
        except OSError:
            self.send_error(404)
            return
        content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if content_type.startswith("text/") or content_type in {"application/javascript", "application/json"}:
            content_type += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.add_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        print(f"{self.address_string()} - {format % args}")


def main() -> None:
    host = os.environ.get("B_RECORDS_HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", os.environ.get("B_RECORDS_PORT", "8000")))
    initialize_database()
    print(f"B-records ERP running at http://{host}:{port}")
    ThreadingHTTPServer((host, port), BRecordsHandler).serve_forever()


if __name__ == "__main__":
    main()
