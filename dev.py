#!/usr/bin/env python3
"""Servidor local de desenvolvimento: arquivos estáticos + /api/raw igual ao da Vercel.
Uso: python3 -I dev.py [porta]   (só escuta em 127.0.0.1)"""
import http.server, os, re, sys, urllib.parse, urllib.request

HOSTS = [r"^images\.hive\.blog$", r"^files\.peakd\.com$", r"^images\.ecency\.com$", r"^img\.inleo\.io$",
         r"^cdn\.steemitimages\.com$", r"^steemitimages\.com$", r"^files\.3speak\.tv$", r"^ipfs\.skatehive\.app$",
         r"\.mypinata\.cloud$", r"^gateway\.pinata\.cloud$", r"^ipfs\.io$", r"^[a-z0-9-]+\.b-cdn\.net$",
         r"^i\.ibb\.co$", r"^i\.imgur\.com$", r"^usercontent\.one$"]
CSP = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' https: data: blob:; connect-src 'self' https:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
RAIZ = os.path.dirname(os.path.abspath(__file__))

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=RAIZ, **k)
    def end_headers(s):
        s.send_header("Content-Security-Policy", CSP); s.send_header("Referrer-Policy", "no-referrer"); super().end_headers()
    def log_message(s, *a): pass
    def do_GET(s):
        if not s.path.startswith("/api/raw"): return super().do_GET()
        u = urllib.parse.parse_qs(urllib.parse.urlparse(s.path).query).get("u", [""])[0]
        p = urllib.parse.urlparse(u)
        if p.scheme != "https" or not any(re.search(h, p.hostname or "") for h in HOSTS):
            s.send_error(403, "host not allowed"); return
        try:
            r = urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "metadata.skatehive.app"}), timeout=40)
            data = r.read(30 * 1024 * 1024); tipo = r.headers.get("content-type", "")
        except Exception as e:
            s.send_error(502, str(e)[:60]); return
        s.send_response(200); s.send_header("content-type", tipo); s.send_header("access-control-allow-origin", "*"); s.end_headers(); s.wfile.write(data)

http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 8801), H).serve_forever()
