import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
from fastapi import HTTPException

from server.app import platform_of, validate_url


@pytest.mark.parametrize("url,platform", [
    ("https://www.youtube.com/watch?v=abc", "YouTube"),
    ("https://youtu.be/abc", "YouTube"),
    ("https://www.facebook.com/watch/?v=1", "Facebook"),
    ("https://fb.watch/abc/", "Facebook"),
    ("https://www.tiktok.com/@user/video/123", "TikTok"),
    ("https://www.instagram.com/reel/abc/", "Instagram"),
])
def test_supported(url, platform):
    assert validate_url(url) == url
    assert platform_of(url) == platform


@pytest.mark.parametrize("url", [
    "https://example.com/video.mp4",
    "https://youtube.com.evil.com/watch?v=abc",
    "not a url",
    "",
])
def test_rejected(url):
    with pytest.raises(HTTPException):
        validate_url(url)
