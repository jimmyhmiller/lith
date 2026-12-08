from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
project = Path(__file__).resolve().parent
class Preview(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/revision':
            body = str(max((project/name).stat().st_mtime_ns for name in ('index.html','trail.css'))).encode()
            self.send_response(200)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            super().do_GET()
server = ThreadingHTTPServer(('127.0.0.1',0),Preview)
Path(sys.argv[1]).write_text(str(server.server_port))
server.serve_forever()
