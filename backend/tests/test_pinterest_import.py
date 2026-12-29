"""Тесты безопасного импорта досок/пинов Pinterest и восстановления архивированной идеи."""
import io

from PIL import Image

from app.services import pinterest as pin_svc

SAMPLE_RSS = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Летние &amp; льняные платья</title>
    <description>Вдохновение для пошива</description>
    <item>
      <title>Платье &quot;А-силуэт&quot;</title>
      <link>https://www.pinterest.com/pin/123456789/</link>
      <description>&lt;a href=&quot;https://www.pinterest.com/pin/123456789/&quot;&gt;&lt;img src=&quot;https://i.pinimg.com/236x/ab/cd/ef/abcdef123456.jpg&quot;&gt;&lt;/a&gt;</description>
    </item>
    <item>
      <title>Дубликат</title>
      <link>https://www.pinterest.com/pin/123456789/</link>
      <description>&lt;img src=&quot;https://i.pinimg.com/236x/ab/cd/ef/abcdef123456.jpg&quot;&gt;</description>
    </item>
  </channel>
</rss>
"""


def _make_png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 80), color=(92, 128, 96)).save(buf, format="PNG")
    return buf.getvalue()


def test_pinterest_ssrf_guards(auth_client):
    for bad in ("http://127.0.0.1/secret", "https://example.com/user/board/", "https://evil-pinterest.com/a/b"):
        r = auth_client.post("/api/v1/pinterest/preview", json={"url": bad})
        assert r.status_code == 400, (bad, r.text)
        assert r.json()["error"]["code"] == "invalid_pinterest_url"

    col = auth_client.post("/api/v1/collections", json={"name": "SSRF проверка"}).json()
    bad_img = auth_client.post(f"/api/v1/collections/{col['id']}/pinterest-pin", json={
        "pin_url": "https://www.pinterest.com/pin/1/",
        "image_url": "https://127.0.0.1/internal.png",
        "title": "Bad",
    })
    assert bad_img.status_code == 400
    assert bad_img.json()["error"]["code"] == "invalid_image_url"


def test_pinterest_rss_parsing_and_preview(auth_client, monkeypatch):
    def fake_fetch(url, *, max_bytes=4 * 1024 * 1024, timeout=10):
        assert url.endswith(".rss")
        return SAMPLE_RSS.encode("utf-8"), "text/xml; charset=utf-8", url

    monkeypatch.setattr(pin_svc, "_fetch_bytes", fake_fetch)

    r = auth_client.post("/api/v1/pinterest/preview", json={
        "url": "https://ru.pinterest.com/anastasia/letnie-platya/",
    })
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["kind"] == "board"
    assert data["board_title"] == "Летние & льняные платья"
    assert data["source_url"] == "https://www.pinterest.com/anastasia/letnie-platya/"
    assert len(data["items"]) == 1
    assert data["items"][0]["title"] == 'Платье "А-силуэт"'
    assert "/736x/" in data["items"][0]["image_url"]
    assert "/236x/" in data["items"][0]["thumb_url"]


def test_pinterest_pin_import_dedupe_and_unarchive(auth_client, monkeypatch):
    png = _make_png_bytes()

    def fake_fetch(url, *, max_bytes=10 * 1024 * 1024, timeout=10):
        return png, "image/png", url

    monkeypatch.setattr(pin_svc, "_fetch_bytes", fake_fetch)

    board_url = "https://www.pinterest.com/anastasia/linen/"
    col = auth_client.post("/api/v1/collections", json={
        "name": "Льняная капсула",
        "pinterest_url": board_url,
    }).json()
    assert col["pinterest_url"] == board_url

    pin_payload = {
        "pin_url": "https://www.pinterest.com/pin/987654321/",
        "image_url": "https://i.pinimg.com/736x/ab/cd/ef/abcdef123456.jpg",
        "thumb_url": "https://i.pinimg.com/236x/ab/cd/ef/abcdef123456.jpg",
        "title": "Сарафан из льна",
    }
    first = auth_client.post(f"/api/v1/collections/{col['id']}/pinterest-pin", json=pin_payload)
    assert first.status_code == 200, first.text
    assert first.json()["skipped"] is False
    assert first.json()["item"]["thumb_url"]

    dup = auth_client.post(f"/api/v1/collections/{col['id']}/pinterest-pin", json=pin_payload)
    assert dup.status_code == 200, dup.text
    assert dup.json()["skipped"] is True

    detail = auth_client.get(f"/api/v1/collections/{col['id']}").json()
    assert detail["cover_url"] is not None
    assert len(detail["items"]) == 1
    assert detail["pinterest_url"] == board_url

    # Архивация и отмена (Undo) с сохранением pinterest_url
    arch = auth_client.delete(f"/api/v1/collections/{col['id']}")
    assert arch.status_code == 200
    restored = auth_client.patch(f"/api/v1/collections/{col['id']}", json={"archived": False})
    assert restored.status_code == 200, restored.text
    assert restored.json()["archived"] is False
    assert restored.json()["pinterest_url"] == board_url
