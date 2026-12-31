import os
import shutil
import sys
import tempfile
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse

sys.path.insert(0, os.path.dirname(__file__))
from _common import QUALITY_HEIGHTS, ApiError, extract, send_json, validate_url  # noqa: E402
import yt_dlp  # noqa: E402


def ffmpeg_path():
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return None


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        tmp = None
        try:
            params = parse_qs(urlparse(self.path).query)
            url = validate_url((params.get("url") or [""])[0])
            quality = (params.get("quality") or ["720"])[0]
            if quality != "audio" and quality != "best" and quality not in {str(h) for h in QUALITY_HEIGHTS}:
                raise ApiError(400, "Invalid quality.")

            tmp = Path(tempfile.mkdtemp(prefix="vd-"))
            ffmpeg = ffmpeg_path()
            if quality == "audio":
                fmt = "bestaudio/best"
                postprocessors = [{
                    "key": "FFmpegExtractAudio",
                    "preferredcodec": "mp3",
                    "preferredquality": "192",
                }] if ffmpeg else []
                merge = None
            else:
                cap = "" if quality == "best" else f"[height<={quality}]"
                fmt = (
                    f"bestvideo{cap}[ext=mp4]+bestaudio[ext=m4a]"
                    f"/bestvideo{cap}+bestaudio/best{cap}/best"
                )
                postprocessors = []
                merge = "mp4" if ffmpeg else None

            extra = dict(
                format=fmt,
                outtmpl=str(tmp / "%(title).80s.%(ext)s"),
                merge_output_format=merge,
                postprocessors=postprocessors,
                restrictfilenames=True,
            )
            if ffmpeg:
                extra["ffmpeg_location"] = ffmpeg
            try:
                extract(url, download=True, **extra)
            except yt_dlp.utils.DownloadError:
                raise ApiError(
                    422,
                    "Download failed. The video may be private, removed, need a "
                    "login, or be too long for this server. Try a lower quality.",
                )

            files = [p for p in tmp.iterdir() if p.is_file()]
            if not files:
                raise ApiError(500, "Download produced no file. Try another quality.")
            file = max(files, key=lambda p: p.stat().st_size)
            media = "audio/mpeg" if file.suffix == ".mp3" else "video/mp4"
            self.send_response(200)
            self.send_header("Content-Type", media)
            self.send_header("Content-Length", str(file.stat().st_size))
            self.send_header(
                "Content-Disposition",
                f"attachment; filename*=UTF-8''{quote(file.name)}",
            )
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            with open(file, "rb") as fh:
                shutil.copyfileobj(fh, self.wfile, length=1024 * 256)
        except ApiError as e:
            send_json(self, e.status, {"detail": e.message})
        except Exception as e:
            try:
                send_json(self, 500, {"detail": "Download failed. Try a lower quality.", "error": str(e)[:200]})
            except Exception:
                pass
        finally:
            if tmp:
                shutil.rmtree(tmp, ignore_errors=True)
