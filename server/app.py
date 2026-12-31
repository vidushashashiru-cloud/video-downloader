"""Video Downloader API.

Serves the website/PWA and provides:
  POST /api/info      -> metadata + available qualities for a public video link
  GET  /api/download  -> the video file at the requested quality (or MP3 audio)

Supported link sources: YouTube, Facebook, TikTok, Instagram (public posts).
Only download content you own or have permission to download.
"""
import os
import re
import shutil
import tempfile
import time
from collections import defaultdict, deque
from pathlib import Path
from urllib.parse import urlparse

import yt_dlp
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.background import BackgroundTask

ROOT = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT / "web"
MAX_DURATION = int(os.getenv("MAX_DURATION_SECONDS", "7200"))  # 2 hours
ALLOWED_HOSTS = {
    "youtube.com", "youtu.be", "youtube-nocookie.com",
    "facebook.com", "fb.watch", "fb.com",
    "tiktok.com",
    "instagram.com",
}
QUALITY_HEIGHTS = [144, 240, 360, 480, 720, 1080, 1440, 2160]

app = FastAPI(title="Video Downloader API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "*").split(","),
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

_hits: dict[str, deque] = defaultdict(deque)


def rate_limit(request: Request, bucket: str, limit: int) -> None:
    key = f"{bucket}:{request.client.host if request.client else 'unknown'}"
    now = time.time()
    q = _hits[key]
    while q and q[0] < now - 60:
        q.popleft()
    if len(q) >= limit:
        raise HTTPException(429, "Too many requests. Please wait a minute and try again.")
    q.append(now)


def validate_url(url: str) -> str:
    url = (url or "").strip()
    # Share/copy text often includes a title before the link — pull the URL out.
    match = re.search(r"https?://\S+", url)
    if match:
        url = match.group(0).rstrip(').,')
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    if parsed.scheme not in ("http", "https") or not host:
        raise HTTPException(400, "Please paste a valid video link.")
    if not any(host == h or host.endswith("." + h) for h in ALLOWED_HOSTS):
        raise HTTPException(
            400,
            "This link is not supported. Use a YouTube, Facebook, TikTok or Instagram link.",
        )
    return url


def platform_of(url: str) -> str:
    host = (urlparse(url).hostname or "").lower()
    if "youtu" in host:
        return "YouTube"
    if "facebook" in host or "fb." in host:
        return "Facebook"
    if "tiktok" in host:
        return "TikTok"
    return "Instagram"


def extract(url: str, download: bool = False, **opts):
    base = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "socket_timeout": 30,
        "retries": 3,
    }
    base.update(opts)
    with yt_dlp.YoutubeDL(base) as ydl:
        return ydl.extract_info(url, download=download)


class InfoRequest(BaseModel):
    url: str


@app.get("/api/health")
def health():
    return {"ok": True, "service": "video-downloader", "version": "1.0.0"}


@app.post("/api/info")
def info(body: InfoRequest, request: Request):
    rate_limit(request, "info", 20)
    url = validate_url(body.url)
    try:
        data = extract(url)
    except yt_dlp.utils.DownloadError as exc:
        raise HTTPException(
            422,
            "Could not read this video. It may be private, removed, or need a login. "
            "Only public videos work.",
        ) from exc
    if data.get("entries"):  # playlist slipped through: take first item
        data = data["entries"][0]
    duration = data.get("duration") or 0
    if duration and duration > MAX_DURATION:
        raise HTTPException(422, "This video is too long to download here (max 2 hours).")

    heights = sorted({
        min(f["width"], f["height"]) if f.get("width") else f["height"]
        for f in data.get("formats", [])
        if f.get("height") and f.get("vcodec") not in (None, "none")
    })
    qualities = []
    for h in QUALITY_HEIGHTS:
        if heights and min(heights) <= h <= max(heights):
            # actual height delivered = largest available height <= requested
            actual = max(x for x in heights if x <= h)
            if not qualities or qualities[-1]["height"] != actual:
                qualities.append({"height": actual, "label": f"{actual}p"})
    if not qualities and heights:
        qualities = [{"height": heights[-1], "label": f"{heights[-1]}p"}]

    return {
        "title": data.get("title") or "Video",
        "thumbnail": data.get("thumbnail"),
        "duration_seconds": duration,
        "platform": platform_of(url),
        "qualities": qualities,
        "audio": {"label": "MP3 Audio"},
    }


@app.get("/api/download")
def download(
    request: Request,
    url: str = Query(...),
    quality: str = Query("720"),
):
    rate_limit(request, "download", 10)
    url = validate_url(url)
    if quality not in ("audio", "best") and not (quality.isdigit() and 144 <= int(quality) <= 2160):
        raise HTTPException(400, "Invalid quality.")

    tmp = Path(tempfile.mkdtemp(prefix="vd-"))
    if quality == "audio":
        fmt = "bestaudio/best"
        postprocessors = [{
            "key": "FFmpegExtractAudio",
            "preferredcodec": "mp3",
            "preferredquality": "192",
        }]
        merge_format = None
    else:
        fmt = "bestvideo*+bestaudio/best"
        postprocessors = []
        merge_format = "mp4"

    try:
        data = extract(
            url,
            download=True,
            format=fmt,
            format_sort=[] if quality in ("audio", "best") else [f"res:{quality}"],
            outtmpl=str(tmp / "%(title).80s.%(ext)s"),
            merge_output_format=merge_format,
            postprocessors=postprocessors,
            restrictfilenames=True,
        )
    except yt_dlp.utils.DownloadError as exc:
        shutil.rmtree(tmp, ignore_errors=True)
        raise HTTPException(
            422,
            "Download failed. The video may be private, removed, or need a login.",
        ) from exc

    files = [p for p in tmp.iterdir() if p.is_file()]
    if not files:
        shutil.rmtree(tmp, ignore_errors=True)
        raise HTTPException(500, "Download produced no file. Please try another quality.")
    file = max(files, key=lambda p: p.stat().st_size)
    media = "audio/mpeg" if file.suffix == ".mp3" else "video/mp4"
    return FileResponse(
        file,
        media_type=media,
        filename=file.name,
        background=BackgroundTask(shutil.rmtree, tmp, ignore_errors=True),
    )


if WEB_DIR.exists():
    app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
