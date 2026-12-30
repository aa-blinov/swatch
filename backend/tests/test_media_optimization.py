import io

from PIL import Image


def _make_image_bytes(size: tuple[int, int], fmt: str = "JPEG", color=(120, 150, 110)) -> bytes:
    img = Image.new("RGB", size, color)
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


def test_upload_downscales_oversized_image_and_preserves_cache_headers(auth_client):
    raw = _make_image_bytes((3200, 2400), fmt="JPEG")
    res = auth_client.post(
        "/api/v1/media/upload",
        files={"file": ("big.jpg", raw, "image/jpeg")},
    )
    assert res.status_code == 200, res.text
    asset = res.json()
    assert asset["width"] == 1920
    assert asset["height"] == 1440
    assert asset["mime"] == "image/webp"

    full = auth_client.get(f"/api/v1/media/{asset['id']}/content")
    assert full.status_code == 200
    assert full.headers["content-type"] == "image/webp"
    assert full.headers["cache-control"] == "private, max-age=31536000, immutable"
    with Image.open(io.BytesIO(full.content)) as full_img:
        assert full_img.size == (1920, 1440)

    thumb = auth_client.get(f"/api/v1/media/{asset['id']}/content?variant=thumb")
    assert thumb.status_code == 200
    assert thumb.headers["cache-control"] == "private, max-age=31536000, immutable"
    with Image.open(io.BytesIO(thumb.content)) as thumb_img:
        assert thumb_img.size == (480, 360)


def test_upload_does_not_upscale_small_image(auth_client):
    raw = _make_image_bytes((800, 600), fmt="PNG")
    res = auth_client.post(
        "/api/v1/media/upload",
        files={"file": ("small.png", raw, "image/png")},
    )
    assert res.status_code == 200, res.text
    asset = res.json()
    assert asset["width"] == 800
    assert asset["height"] == 600

    full = auth_client.get(f"/api/v1/media/{asset['id']}/content")
    assert full.status_code == 200
    with Image.open(io.BytesIO(full.content)) as full_img:
        assert full_img.size == (800, 600)


def test_analytics_custom_period_validation_and_ordering(auth_client):
    bad = auth_client.get("/api/v1/analytics?period=custom&from=bad-date&to=bad-date")
    assert bad.status_code == 400, bad.text
    assert bad.json()["error"]["code"] == "invalid_period"

    ok = auth_client.get("/api/v1/analytics?period=custom&from=2026-01-01&to=2026-12-31")
    assert ok.status_code == 200, ok.text

    swapped = auth_client.get("/api/v1/analytics?period=custom&from=2026-12-31&to=2026-01-01")
    assert swapped.status_code == 200, swapped.text
