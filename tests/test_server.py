from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from hercules_analytics.__main__ import make_server


class LocalServerTest(unittest.TestCase):
    def test_production_routes(self):
        with TemporaryDirectory() as temporary:
            dist = Path(temporary)
            (dist / "index.html").write_text("<h1>Hercules Analytics</h1>", encoding="utf-8")
            (dist / "assets").mkdir()
            (dist / "assets" / "app.js").write_text("export {}", encoding="utf-8")
            (dist / "notes.txt").write_text("not a packaged asset", encoding="utf-8")

            with make_server(dist, 0) as server:
                self.assertEqual(server.server_address[0], "127.0.0.1")
                worker = Thread(target=server.serve_forever)
                worker.start()
                try:
                    self.assertEqual(self.get(server, "/"), (200, b"<h1>Hercules Analytics</h1>"))
                    self.assertEqual(self.get(server, "/api/health"), (200, b'{"status":"ok"}'))
                    self.assertEqual(self.get(server, "/assets/app.js"), (200, b"export {}"))
                    for route in ("/assets/", "/notes.txt", "/api/unknown"):
                        with self.subTest(route=route):
                            self.assertEqual(self.get(server, route)[0], 404)
                    self.assertEqual(self.get(server, "/", headers={"Host": "example.invalid"})[0], 400)
                finally:
                    server.shutdown()
                    worker.join()

    def test_missing_production_build(self):
        with TemporaryDirectory() as temporary:
            with self.assertRaisesRegex(FileNotFoundError, "Build the frontend first"):
                make_server(Path(temporary), 0)

    @staticmethod
    def get(server, route, headers=None):
        connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
        try:
            connection.request("GET", route, headers=headers or {})
            response = connection.getresponse()
            return response.status, response.read()
        finally:
            connection.close()
