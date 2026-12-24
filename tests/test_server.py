from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from hercules_analytics.__main__ import make_server


class LocalServerTest(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.dist = Path(temporary.name)
        (self.dist / "index.html").write_text("<h1>Hercules Analytics</h1>", encoding="utf-8")
        (self.dist / "assets").mkdir()
        (self.dist / "assets" / "app.js").write_text("export {}", encoding="utf-8")
        (self.dist / "notes.txt").write_text("not a packaged asset", encoding="utf-8")

    def start_server(self, api=None):
        server = make_server(self.dist, 0, api=api)
        self.addCleanup(server.server_close)
        worker = Thread(target=server.serve_forever)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(server.shutdown)
        return server

    def test_production_routes(self):
        server = self.start_server()
        self.assertEqual(server.server_address[0], "127.0.0.1")
        self.assertEqual(self.request(server, "/"), (200, b"<h1>Hercules Analytics</h1>"))
        self.assertEqual(self.request(server, "/api/health"), (200, b'{"status":"ok"}'))
        self.assertEqual(self.request(server, "/assets/app.js"), (200, b"export {}"))
        for route in ("/assets/", "/notes.txt", "/api/unknown"):
            with self.subTest(route=route):
                self.assertEqual(self.request(server, route)[0], 404)
        self.assertEqual(self.request(server, "/", headers={"Host": "example.invalid"})[0], 400)

    def test_state_changes_require_exact_origin_and_session(self):
        caught = []

        def api(method, path, query, payload):
            caught.append((method, path, query, payload))
            return 200, {"saved": True}

        server = self.start_server(api)
        origin = f"http://127.0.0.1:{server.server_port}"
        for rejected in ({"Origin": "https://example.invalid"}, {"Sec-Fetch-Site": "cross-site"}):
            self.assertEqual(self.request(server, "/api/session", headers=rejected)[0], 403)
        status, token_payload = self.request(server, "/api/session")
        self.assertEqual(status, 200)
        token = json.loads(token_payload)["token"]
        valid = {"Origin": origin, "X-Local-Session": token, "Content-Type": "application/json"}
        for rejected in (
            {**valid, "Origin": "https://example.invalid"},
            {**valid, "Origin": f"http://localhost:{server.server_port}"},
            {**valid, "X-Local-Session": "wrong"},
            {**valid, "Sec-Fetch-Site": "cross-site"},
            {"X-Local-Session": token, "Content-Type": "application/json"},
        ):
            with self.subTest(rejected=rejected.keys()):
                self.assertEqual(self.request(server, "/api/note", method="POST", body=b"", headers=rejected)[0], 403)
        self.assertEqual(self.request(server, "/api/note", method="POST", body=b"[]", headers=valid)[0], 400)
        self.assertEqual(self.request(server, "/api/note", method="POST", body=b"{}", headers={**valid, "Content-Type": "text/plain"})[0], 415)
        self.assertEqual(caught, [])
        self.assertEqual(
            self.request(server, "/api/note?scope=day", method="PATCH", body=b'{"text":"fixture"}', headers=valid),
            (200, b'{"saved":true}'),
        )
        self.assertEqual(caught, [("PATCH", "/api/note", {"scope": ["day"]}, {"text": "fixture"})])

    def test_api_exception_is_generic(self):
        def api(*_):
            raise ValueError("native credentials should not escape")

        self.assertEqual(self.request(self.start_server(api), "/api/info"), (500, b'{"error":"Request failed"}'))

    def test_missing_production_build(self):
        (self.dist / "index.html").unlink()
        with self.assertRaisesRegex(FileNotFoundError, "Build the frontend first"):
            make_server(self.dist, 0)

    @staticmethod
    def request(server, route, *, method="GET", body=None, headers=None):
        connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
        try:
            connection.request(method, route, body=body, headers=headers or {})
            response = connection.getresponse()
            return response.status, response.read()
        finally:
            connection.close()
