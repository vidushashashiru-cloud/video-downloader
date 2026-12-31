import json
import os
import sys
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(__file__))
from _common import ApiError, MAX_DURATION, extract, platform_of, qualities_of, send_json, validate_url  # noqa: E402
import yt_dlp  # noqa: E402


class handler(BaseHTTPRequestHandler):
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(length) or b"{}")
            url = validate_url(body.get("url", ""))
            try:
                data = extract(url)
            except yt_dlp.utils.DownloadError:
                raise ApiError(
                    422,
                    "Could not read this video. It may be private, removed, "
                    "or need a login. Only public videos work.",
                )
            if data.get("entries"):
                data = data["entries"][0]
            duration = data.get("duration") or 0
            if duration and duration > MAX_DURATION:
                raise ApiError(422, "This video is too long (max 2 hours).")
            send_json(self, 200, {
                "title": data.get("title") or "Video",
                "thumbnail": data.get("thumbnail"),
                "duration_seconds": duration,
                "platform": platform_of(url),
                "qualities": qualities_of(data),
                "audio": {"label": "Audio"},
            })
        except ApiError as e:
            send_json(self, e.status, {"detail": e.message})
        except Exception as e:
            send_json(self, 500, {"detail": "Something went wrong. Please try again.", "error": str(e)[:200]})
