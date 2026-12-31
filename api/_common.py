"""Shared helpers for the Vercel serverless API.

Public videos only. Only download content you own or have permission for.
"""
import base64
import json
import os
import re
import shutil
import tempfile
from urllib.parse import urlparse

import yt_dlp

ALLOWED_HOSTS = {
    "youtube.com", "youtu.be", "youtube-nocookie.com",
    "facebook.com", "fb.watch", "fb.com",
    "tiktok.com",
    "instagram.com",
}
QUALITY_HEIGHTS = [144, 240, 360, 480, 720, 1080, 1440, 2160]
MAX_DURATION = 7200


class ApiError(Exception):
    def __init__(self, status, message):
        self.status = status
        self.message = message


def validate_url(url):
    url = (url or "").strip()
    # Share/copy text often includes a title before the link — pull the URL out.
    match = re.search(r"https?://\S+", url)
    if match:
        url = match.group(0).rstrip(').,')
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    if parsed.scheme not in ("http", "https") or not host:
        raise ApiError(400, "Please paste a valid video link.")
    if not any(host == h or host.endswith("." + h) for h in ALLOWED_HOSTS):
        raise ApiError(400, "Use a YouTube, Facebook, TikTok or Instagram link.")
    return url


def platform_of(url):
    host = (urlparse(url).hostname or "").lower()
    if "youtu" in host:
        return "YouTube"
    if "facebook" in host or "fb." in host:
        return "Facebook"
    if "tiktok" in host:
        return "TikTok"
    return "Instagram"


def _opts(**extra):
    opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "socket_timeout": 20,
        "retries": 2,
    }
    # YouTube needs a JS runtime for full format lists.
    deno_bin = shutil.which("deno")
    if not deno_bin:
        try:
            from deno import find_deno_bin
            deno_bin = find_deno_bin()
        except Exception:
            deno_bin = None
    if deno_bin:
        opts["js_runtimes"] = {"deno": {"path": deno_bin}}
    elif shutil.which("node"):
        opts["js_runtimes"] = {"node": {}}
    # Optional: COOKIES_B64 env var (base64 cookies.txt) for sites that
    # block datacenter IPs (e.g. YouTube on Vercel). Set it in Vercel env
    # vars yourself; never share cookies in chat.
    cookies_b64 = os.getenv("COOKIES_B64")
    if cookies_b64:
        try:
            path = os.path.join(tempfile.gettempdir(), "vd-cookies.txt")
            with open(path, "wb") as fh:
                fh.write(base64.b64decode(cookies_b64))
            opts["cookiefile"] = path
        except Exception:
            pass
    try:
        from yt_dlp.networking.impersonate import ImpersonateTarget
        opts["impersonate"] = ImpersonateTarget("chrome")
    except Exception:
        pass
    opts.update(extra)
    return opts


def extract(url, download=False, **extra):
    """Extract info; fall back to the android_vr client for YouTube bot checks."""
    try:
        with yt_dlp.YoutubeDL(_opts(**extra)) as ydl:
            return ydl.extract_info(url, download=download)
    except yt_dlp.utils.DownloadError as first_error:
        if platform_of(url) != "YouTube":
            raise
        last_error = first_error
        for client in (["android_vr"], ["tv"], ["mweb"], ["ios"]):
            fallback = dict(extra)
            fallback["extractor_args"] = {"youtube": {"player_client": client}}
            try:
                with yt_dlp.YoutubeDL(_opts(**fallback)) as ydl:
                    return ydl.extract_info(url, download=download)
            except yt_dlp.utils.DownloadError as exc:
                last_error = exc
        raise last_error


def send_json(handler, status, payload):
    body = json.dumps(payload).encode()
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Access-Control-Allow-Origin", "*")
    handler.end_headers()
    handler.wfile.write(body)


def qualities_of(data):
    sides = set()
    for f in data.get("formats", []):
        if f.get("vcodec") in (None, "none"):
            continue
        w, h = f.get("width"), f.get("height")
        if w and h:
            sides.add(min(w, h))
        elif h:
            sides.add(h)
    sides = sorted(sides)
    out = []
    for cap in QUALITY_HEIGHTS:
        if sides and min(sides) <= cap <= max(sides):
            actual = max(x for x in sides if x <= cap)
            if not out or out[-1]["height"] != actual:
                out.append({"height": actual, "label": f"{actual}p"})
    if not out and sides:
        out = [{"height": sides[-1], "label": f"{sides[-1]}p"}]
    return out
