"""Small GIPHY search service. The upstream API key never reaches clients."""
import json
import os
import re
import time
from collections import defaultdict, deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen

MAX_RESPONSE = 2 * 1024 * 1024
HITS = defaultdict(deque)
LOCK = Lock()


def trusted_url(value):
    try:
        url = urlsplit(value)
        return url.scheme == "https" and (url.hostname == "giphy.com" or url.hostname.endswith(".giphy.com")) and url.port is None
    except (ValueError, AttributeError):
        return False


def search_gifs(query, key):
    params = {"api_key": key, "limit": "24", "rating": "pg-13"}
    endpoint = "trending"
    if query:
        endpoint = "search"
        params.update({"q": query, "lang": "fr"})
    request = Request("https://api.giphy.com/v1/gifs/" + endpoint + "?" + urlencode(params), headers={"User-Agent": "MagicPlus-GIF/1"})
    with urlopen(request, timeout=10) as response:
        raw = response.read(MAX_RESPONSE + 1)
    if len(raw) > MAX_RESPONSE:
        raise ValueError("Response too large")
    payload = json.loads(raw)
    output = []
    for item in payload.get("data", []):
        if not isinstance(item, dict):
            continue
        ident = item.get("id", "")
        images = item.get("images") or {}
        preview = images.get("fixed_width_small") or {}
        full = images.get("downsized") or images.get("fixed_width") or {}
        if not isinstance(ident, str) or not re.fullmatch(r"[A-Za-z0-9]{1,64}", ident):
            continue
        if not trusted_url(preview.get("url")) or not trusted_url(full.get("url")):
            continue
        try:
            width = max(1, min(int(preview.get("width", 100)), 10000))
            height = max(1, min(int(preview.get("height", 100)), 10000))
        except (ValueError, TypeError):
            width = height = 100
        output.append({"id": ident, "title": str(item.get("title") or "")[:120], "previewUrl": preview["url"], "url": full["url"], "width": width, "height": height})
    return output


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def authenticate(header):
    if not re.fullmatch(r"Bearer [A-Za-z0-9_\-]{20,512}", header or ""):
        return None
    # The token is sent only to the internal relay, never to GIPHY or a redirect.
    request = Request("http://magicpluscore-relais-plzg0v:8787/v1/profile/me", headers={"Authorization": header})
    with build_opener(NoRedirect()).open(request, timeout=5) as response:
        profile = json.loads(response.read(65537))
    account = profile.get("userId") or profile.get("discordId")
    return account if isinstance(account, str) and account else None


def allow_hit(identity, limit):
    now = time.monotonic()
    with LOCK:
        hits = HITS[identity]
        while hits and hits[0] < now - 60:
            hits.popleft()
        if len(hits) >= limit:
            return False
        hits.append(now)
        if len(HITS) > 10000:
            for address in list(HITS):
                if not HITS[address] or HITS[address][-1] < now - 60:
                    del HITS[address]
    return True


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, data):
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        origin = self.headers.get("Origin", "")
        if origin in {"https://magicplus.iptron.xyz", "http://localhost:5173", "http://127.0.0.1:5173"}:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.end_headers()
        self.wfile.write(payload)

    def do_OPTIONS(self):
        origin = self.headers.get("Origin", "")
        if self.path.split("?", 1)[0] != "/v1/gifs" or origin not in {"https://magicplus.iptron.xyz", "http://localhost:5173", "http://127.0.0.1:5173"}:
            self.respond(403, {"error": "Origin not allowed"})
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization")
        self.send_header("Vary", "Origin")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/health" and self.client_address[0] in {"127.0.0.1", "::1"}:
            self.respond(200, {"ok": True, "configured": bool(os.environ.get("GIPHY_API_KEY", "").strip())})
            return
        if url.path != "/v1/gifs":
            self.respond(404, {"error": "Not found"})
            return
        # Limit authentication attempts before calling the relay as well as searches per account.
        address = self.headers.get("CF-Connecting-IP", self.client_address[0])[:64]
        if not allow_hit("ip:" + address, 180):
            self.respond(429, {"error": "Trop de requetes."})
            return
        try:
            account = authenticate(self.headers.get("Authorization", ""))
        except HTTPError as error:
            if error.code in (401, 403):
                self.respond(401, {"error": "Session MagicPlus ou compte requis."})
            else:
                self.respond(503, {"error": "Verification de session indisponible."})
            return
        except (URLError, TimeoutError, ValueError, TypeError, json.JSONDecodeError):
            self.respond(503, {"error": "Verification de session indisponible."})
            return
        if not account:
            self.respond(401, {"error": "Session MagicPlus ou compte requis."})
            return
        if not allow_hit("account:" + account, 60):
            self.respond(429, {"error": "Trop de recherches, reessayez dans un instant."})
            return
        key = os.environ.get("GIPHY_API_KEY", "").strip()
        if not key:
            self.respond(503, {"error": "Le service GIF n'est pas encore configure."})
            return
        query = parse_qs(url.query).get("q", [""])[0].strip()[:100]
        try:
            self.respond(200, {"data": search_gifs(query, key)})
        except (HTTPError, URLError, TimeoutError, ValueError, TypeError, json.JSONDecodeError):
            self.respond(502, {"error": "Le service GIPHY est temporairement indisponible."})

    def log_message(self, fmt, *args):
        # Do not log request query strings or upstream URLs containing the API key.
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8097"))), Handler).serve_forever()
