import argparse
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path


class AnalyticsHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        port = self.server.server_port
        local_hosts = {"127.0.0.1", "localhost"}
        allowed_hosts = {f"{host}:{port}" for host in local_hosts}
        if port == 80:
            allowed_hosts.update(local_hosts)
        if self.headers.get("Host", "").lower() not in allowed_hosts:
            self.send_error(HTTPStatus.BAD_REQUEST, "Expected a local host")
            return None

        route = self.path.partition("?")[0]
        if route == "/api/health":
            body = b'{"status":"ok"}'
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return BytesIO(body)

        root = Path(self.directory)
        requested_file = Path(self.translate_path(self.path)).resolve()
        if route == "/":
            requested_file = (root / "index.html").resolve()

        is_index = route in {"/", "/index.html"} and requested_file == root / "index.html"
        is_asset = route.startswith("/assets/") and requested_file.is_relative_to(root / "assets")
        if not (is_index or is_asset) or not requested_file.is_file():
            self.send_error(HTTPStatus.NOT_FOUND)
            return None
        return super().send_head()


def make_server(dist: Path, port: int) -> ThreadingHTTPServer:
    if not (dist / "index.html").is_file():
        raise FileNotFoundError("Build the frontend first with npm run build in frontend.")
    return ThreadingHTTPServer(
        ("127.0.0.1", port),
        partial(AnalyticsHandler, directory=str(dist.resolve())),
    )


def main():
    parser = argparse.ArgumentParser(description="Serve the built Hercules Analytics frontend.")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("--port must be between 0 and 65535")

    dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
    try:
        server = make_server(dist, args.port)
    except OSError as error:
        parser.error(str(error))

    with server:
        print(f"Hercules Analytics is available at http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
