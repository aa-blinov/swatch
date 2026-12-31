"""Тесты официальной интеграции Pinterest API v5 (OAuth 2.0 + синхронизация досок)."""
from __future__ import annotations

import base64
import io
import urllib.parse
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from PIL import Image
from sqlalchemy import select

from app.core.config import get_settings
from app.database.models import Collection, PinterestConnection, PinterestOAuthState, User
from app.database.session import SessionLocal
from app.services import pinterest as pin_svc


def _make_png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 80), color=(92, 128, 96)).save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture
def configured_pinterest(monkeypatch):
    monkeypatch.setenv("PINTEREST_CLIENT_ID", "test-client-id")
    monkeypatch.setenv("PINTEREST_CLIENT_SECRET", "test-client-secret")
    monkeypatch.setenv("PINTEREST_REDIRECT_URI", "https://swatch.example/api/v1/pinterest/oauth/callback")
    monkeypatch.setenv("PINTEREST_API_BASE", "https://api.pinterest.com/v5")
    get_settings.cache_clear()
    try:
        yield
    finally:
        get_settings.cache_clear()


@pytest.fixture
def unconfigured_pinterest(monkeypatch):
    monkeypatch.delenv("PINTEREST_CLIENT_ID", raising=False)
    monkeypatch.delenv("PINTEREST_CLIENT_SECRET", raising=False)
    monkeypatch.delenv("PINTEREST_REDIRECT_URI", raising=False)
    get_settings.cache_clear()
    try:
        yield
    finally:
        get_settings.cache_clear()


def test_pinterest_status_unconfigured_and_configured(auth_client, unconfigured_pinterest, monkeypatch):
    auth_client.post("/api/v1/pinterest/disconnect", json={})
    r = auth_client.get("/api/v1/pinterest/status")
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["configured"] is False
    assert data["connected"] is False
    assert data["redirect_uri"].endswith("/api/v1/pinterest/oauth/callback")

    monkeypatch.setenv("PINTEREST_CLIENT_ID", "cid-123")
    monkeypatch.setenv("PINTEREST_CLIENT_SECRET", "sec-456")
    monkeypatch.setenv("PINTEREST_REDIRECT_URI", "https://atelier.test/api/v1/pinterest/oauth/callback")
    get_settings.cache_clear()
    try:
        r2 = auth_client.get("/api/v1/pinterest/status")
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["configured"] is True
        assert d2["redirect_uri"] == "https://atelier.test/api/v1/pinterest/oauth/callback"
    finally:
        get_settings.cache_clear()


def test_pinterest_oauth_flow_replay_cancel_and_session_guard(auth_client, configured_pinterest, monkeypatch):
    captured_token_calls = []

    def fake_api_request(method, url, *, headers, body=None, timeout=15):
        if method == "POST" and url.endswith("/oauth/token"):
            captured_token_calls.append((headers, body.decode("utf-8") if body else ""))
            return 200, {
                "access_token": "at_initial_123",
                "refresh_token": "rt_initial_456",
                "expires_in": 3600,
                "refresh_token_expires_in": 5184000,
                "scope": "user_accounts:read,boards:read,boards:read_secret,pins:read,pins:read_secret",
            }
        if method == "GET" and url.endswith("/user_account"):
            assert headers["Authorization"] == "Bearer at_initial_123"
            return 200, {"username": "anastasia_atelier", "account_type": "BUSINESS"}
        raise AssertionError(f"Unexpected call: {method} {url}")

    monkeypatch.setattr(pin_svc, "_api_request", fake_api_request)

    start = auth_client.post("/api/v1/pinterest/oauth/start", json={"return_to": "/collections"})
    assert start.status_code == 200, start.text
    auth_url = start.json()["authorize_url"]
    parsed = urllib.parse.urlparse(auth_url)
    qs = urllib.parse.parse_qs(parsed.query)
    assert parsed.netloc == "www.pinterest.com"
    assert qs["client_id"] == ["test-client-id"]
    assert "boards:read_secret" in qs["scope"][0]
    assert "pins:read_secret" in qs["scope"][0]
    assert "user_accounts:read" in qs["scope"][0]
    state = qs["state"][0]

    # Успешный callback с Basic Auth и continuous_refresh=true
    cb = auth_client.get(
        f"/api/v1/pinterest/oauth/callback?code=authcode99&state={state}",
        follow_redirects=False,
    )
    assert cb.status_code == 302
    assert cb.headers["location"] == "/collections?pinterest=connected"
    assert len(captured_token_calls) == 1
    expected_basic = "Basic " + base64.b64encode(b"test-client-id:test-client-secret").decode("ascii")
    assert captured_token_calls[0][0]["Authorization"] == expected_basic
    assert "continuous_refresh=true" in captured_token_calls[0][1]
    assert "grant_type=authorization_code" in captured_token_calls[0][1]

    # Повторное использование state отклоняется
    replay = auth_client.get(
        f"/api/v1/pinterest/oauth/callback?code=authcode99&state={state}",
        follow_redirects=False,
    )
    assert replay.status_code == 302
    assert "pinterest=error" in replay.headers["location"]

    # Отмена пользователем
    start_cancel = auth_client.post("/api/v1/pinterest/oauth/start", json={"return_to": "/profile?tab=settings"})
    state_cancel = urllib.parse.parse_qs(urllib.parse.urlparse(start_cancel.json()["authorize_url"]).query)["state"][0]
    cancelled = auth_client.get(
        f"/api/v1/pinterest/oauth/callback?error=access_denied&state={state_cancel}",
        follow_redirects=False,
    )
    assert cancelled.status_code == 302
    assert cancelled.headers["location"] == "/profile?tab=settings&pinterest=cancelled"

    # Защита от чужой cookie-сессии при callback
    with SessionLocal() as db:
        other = User(username="other_pin_user", password_hash="x", display_name="Other")
        db.add(other)
        db.flush()
        db.add(PinterestOAuthState(
            state="foreign-state-token",
            user_id=other.id,
            return_to="/profile?tab=settings",
            expires_at=datetime.now(UTC) + timedelta(minutes=10),
        ))
        db.commit()
    mismatch = auth_client.get(
        "/api/v1/pinterest/oauth/callback?code=abc&state=foreign-state-token",
        follow_redirects=False,
    )
    assert mismatch.status_code == 302
    assert "pinterest=error" in mismatch.headers["location"]

    st = auth_client.get("/api/v1/pinterest/status").json()
    assert st["connected"] is True
    assert st["username"] == "anastasia_atelier"


def test_pinterest_boards_refresh_and_secret_boards(auth_client, configured_pinterest, monkeypatch):
    # Имитируем просроченный access_token и проверяем ротацию refresh_token
    with SessionLocal() as db:
        user = db.execute(select(User)).scalars().first()
        conn = db.execute(select(PinterestConnection).where(PinterestConnection.user_id == user.id)).scalar_one_or_none()
        if not conn:
            conn = PinterestConnection(
                user_id=user.id,
                pinterest_username="anastasia_atelier",
                access_token="expired_token",
                refresh_token="old_refresh_token",
                token_expires_at=datetime.now(UTC) - timedelta(minutes=10),
            )
            db.add(conn)
        else:
            conn.access_token = "expired_token"
            conn.refresh_token = "old_refresh_token"
            conn.token_expires_at = datetime.now(UTC) - timedelta(minutes=10)
        db.commit()

    def fake_api_request(method, url, *, headers, body=None, timeout=15):
        if method == "POST" and url.endswith("/oauth/token"):
            assert "grant_type=refresh_token" in body.decode("utf-8")
            assert "refresh_token=old_refresh_token" in body.decode("utf-8")
            return 200, {
                "access_token": "at_refreshed_999",
                "refresh_token": "rt_rotated_888",
                "expires_in": 2592000,
                "refresh_token_expires_in": 5184000,
            }
        if method == "GET" and "/boards?" in url:
            assert "privacy=ALL" in url
            assert headers["Authorization"] == "Bearer at_refreshed_999"
            return 200, {
                "items": [
                    {
                        "id": "board-pub-1",
                        "name": "Летние платья",
                        "description": "Публичная",
                        "privacy": "PUBLIC",
                        "pin_count": 3,
                        "url": "/anastasia/letnie-platya/",
                        "media": {"image_cover_url": "https://i.pinimg.com/400x300/aa/bb/cc.jpg"},
                    },
                    {
                        "id": "board-sec-2",
                        "name": "Секретные эскизы",
                        "description": "Закрытая",
                        "privacy": "SECRET",
                        "pin_count": 5,
                        "media": {"pin_thumbnail_urls": ["https://i.pinimg.com/150x150/dd/ee/ff.jpg"]},
                        "owner": {"username": "anastasia_atelier"},
                    },
                ],
                "bookmark": None,
            }
        raise AssertionError(f"Unexpected call: {method} {url}")

    monkeypatch.setattr(pin_svc, "_api_request", fake_api_request)

    r = auth_client.get("/api/v1/pinterest/boards")
    assert r.status_code == 200, r.text
    boards = r.json()
    assert len(boards) == 2
    assert {b["privacy"] for b in boards} == {"PUBLIC", "SECRET"}
    assert boards[0]["board_url"] == "https://www.pinterest.com/anastasia/letnie-platya/"
    assert boards[1]["cover_url"] == "https://i.pinimg.com/150x150/dd/ee/ff.jpg"

    with SessionLocal() as db:
        conn = db.execute(select(PinterestConnection)).scalar_one()
        assert conn.access_token == "at_refreshed_999"
        assert conn.refresh_token == "rt_rotated_888"


def test_pinterest_sync_batches_ssrf_tombstone_unlink_and_unarchive(auth_client, configured_pinterest, monkeypatch):
    png = _make_png_bytes()
    dl_calls = []

    def fake_fetch_image(url, *, max_bytes=10 * 1024 * 1024, timeout=10):
        dl_calls.append(url)
        return png, "image/png"

    def fake_api_request(method, url, *, headers, body=None, timeout=15):
        if method == "GET" and "/boards/board-sec-2/pins?" in url:
            return 200, {
                "items": [
                    {
                        "id": "pin-1",
                        "title": "Платье из льна",
                        "media": {"images": {"1200x": {"url": "https://i.pinimg.com/1200x/11/22/33.jpg"}}},
                    },
                    {
                        "id": "pin-2-video",
                        "title": "Видео рукава",
                        "media": {"cover_image_url": "https://i.pinimg.com/736x/44/55/66.jpg"},
                    },
                    {
                        "id": "pin-3-ssrf",
                        "title": "Плохой URL",
                        "media": {"images": {"1200x": {"url": "https://127.0.0.1/internal.png"}}},
                    },
                ],
                "bookmark": None,
            }
        raise AssertionError(f"Unexpected call: {method} {url}")

    monkeypatch.setattr(pin_svc, "_api_request", fake_api_request)
    monkeypatch.setattr(pin_svc, "_fetch_image_bytes", fake_fetch_image)

    lk = auth_client.post("/api/v1/pinterest/links", json={
        "board_id": "board-sec-2",
        "board_name": "Секретные эскизы",
        "board_privacy": "SECRET",
        "board_url": "https://www.pinterest.com/anastasia_atelier/secret/",
        "auto_sync": True,
    })
    assert lk.status_code == 200, lk.text
    link_data = lk.json()
    link_id = link_data["id"]
    col_id = link_data["collection_id"]

    # Первая пачка (limit=1) должна вернуть has_more=True
    b1 = auth_client.post(f"/api/v1/pinterest/links/{link_id}/sync", json={"limit": 1})
    assert b1.status_code == 200, b1.text
    assert b1.json()["added"] == 1
    assert b1.json()["has_more"] is True

    # Вторая пачка добирает видео-обложку и пропускает SSRF-URL
    b2 = auth_client.post(f"/api/v1/pinterest/links/{link_id}/sync", json={"limit": 5})
    assert b2.status_code == 200, b2.text
    assert b2.json()["added"] == 1
    assert b2.json()["has_more"] is False
    assert all("pinimg.com" in u for u in dl_calls)

    # Повторный синк ничего не дублирует
    b3 = auth_client.post(f"/api/v1/pinterest/links/{link_id}/sync", json={"limit": 5})
    assert b3.status_code == 200
    assert b3.json()["added"] == 0

    col = auth_client.get(f"/api/v1/collections/{col_id}").json()
    assert col["pinterest_link_id"] == link_id
    assert len(col["items"]) == 2
    assert col["cover_url"] is not None

    # Удаляем один элемент в Swatch — повторный синк НЕ должен вернуть его (tombstone)
    first_item_id = col["items"][0]["id"]
    del_it = auth_client.delete(f"/api/v1/collections/{col_id}/items/{first_item_id}")
    assert del_it.status_code == 200
    b4 = auth_client.post(f"/api/v1/pinterest/links/{link_id}/sync", json={"limit": 5})
    assert b4.status_code == 200
    assert b4.json()["added"] == 0
    assert len(auth_client.get(f"/api/v1/collections/{col_id}").json()["items"]) == 1

    # sync-all с force=True не дублирует
    sa = auth_client.post("/api/v1/pinterest/sync-all", json={"force": True})
    assert sa.status_code == 200
    assert sa.json()["added"] == 0

    # Переключение auto_sync
    patched_link = auth_client.patch(f"/api/v1/pinterest/links/{link_id}", json={"auto_sync": False})
    assert patched_link.status_code == 200
    assert patched_link.json()["auto_sync"] is False

    # Архивация и восстановление идеи сохраняют привязку к доске
    assert auth_client.delete(f"/api/v1/collections/{col_id}").status_code == 200
    restored = auth_client.patch(f"/api/v1/collections/{col_id}", json={"archived": False})
    assert restored.status_code == 200
    assert restored.json()["archived"] is False
    assert restored.json()["pinterest_link_id"] == link_id

    # Отвязка и отключение сохраняют Идею и её фото
    assert auth_client.delete(f"/api/v1/pinterest/links/{link_id}").status_code == 200
    assert auth_client.post("/api/v1/pinterest/disconnect", json={}).status_code == 200
    final_col = auth_client.get(f"/api/v1/collections/{col_id}").json()
    assert final_col["pinterest_link_id"] is None
    assert len(final_col["items"]) == 1
    with SessionLocal() as db:
        assert db.get(Collection, uuid.UUID(col_id)) is not None


SAMPLE_PUBLIC_RSS = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Льняные &amp; летние образы</title>
    <description>Публичная доска вдохновения</description>
    <item>
      <title>Сарафан &quot;Прованс&quot;</title>
      <link>https://www.pinterest.com/pin/555111222/</link>
      <description>&lt;a href=&quot;https://www.pinterest.com/pin/555111222/&quot;&gt;&lt;img src=&quot;https://i.pinimg.com/236x/aa/bb/cc/aabbcc.jpg&quot;&gt;&lt;/a&gt;</description>
    </item>
    <item>
      <title>Жакет изо льна</title>
      <link>https://www.pinterest.com/pin/555111333/</link>
      <description>&lt;img src=&quot;https://i.pinimg.com/474x/dd/ee/ff/ddeeff.jpg&quot;&gt;</description>
    </item>
  </channel>
</rss>
"""


SAMPLE_PUBLIC_PIDGETS = """{
  "status": "success",
  "data": {
    "board": {
      "name": "&#1051;&#1100;&#1085;&#1103;&#1085;&#1099;&#1077; &amp; &#1083;&#1077;&#1090;&#1085;&#1080;&#1077; &#1086;&#1073;&#1088;&#1072;&#1079;&#1099;",
      "description": "&#1055;&#1091;&#1073;&#1083;&#1080;&#1095;&#1085;&#1072;&#1103; &#1076;&#1086;&#1089;&#1082;&#1072; &#1074;&#1076;&#1086;&#1093;&#1085;&#1086;&#1074;&#1077;&#1085;&#1080;&#1103;"
    },
    "pins": [
      {
        "id": "665969863695650224",
        "description": "&#1057;&#1072;&#1088;&#1072;&#1092;&#1072;&#1085; &quot;&#1055;&#1088;&#1086;&#1074;&#1072;&#1085;&#1089;&quot;",
        "images": {
          "236x": {"url": "https://i.pinimg.com/236x/aa/bb/cc/aabbcc.jpg"},
          "564x": {"url": "https://i.pinimg.com/564x/aa/bb/cc/aabbcc.jpg"}
        }
      },
      {
        "id": "665969863695646691",
        "description": "&#1046;&#1072;&#1082;&#1077;&#1090; &#1080;&#1079;&#1086; &#1083;&#1100;&#1085;&#1072;",
        "images": {
          "236x": {"url": "https://i.pinimg.com/236x/dd/ee/ff/ddeeff.jpg"},
          "474x": {"url": "https://i.pinimg.com/474x/dd/ee/ff/ddeeff.jpg"}
        }
      }
    ]
  }
}
"""


def test_pinterest_public_board_ssrf_guards(auth_client, unconfigured_pinterest):
    for bad in (
        "http://127.0.0.1/user/board/",
        "https://example.com/user/board/",
        "https://www.pinterest.com/pin/123456/",
        "https://www.pinterest.com/search/pins/",
        "https://www.pinterest.com/onlyuser/",
    ):
        r = auth_client.post("/api/v1/pinterest/public-links", json={"url": bad})
        assert r.status_code == 400, (bad, r.text)
        assert r.json()["error"]["code"] == "invalid_pinterest_url"


def test_pinterest_public_board_link_sync_tombstone_and_sync_all(auth_client, unconfigured_pinterest, monkeypatch):
    png = _make_png_bytes()
    fetch_urls = []

    def fake_expand_pinit(url, *, timeout=10):
        fetch_urls.append(url)
        return "https://ru.pinterest.com/anastasia/letnie-obrazy/"

    def fake_public_fetch(url, *, max_bytes=6 * 1024 * 1024, timeout=12):
        fetch_urls.append(url)
        assert url == "https://api.pinterest.com/v3/pidgets/boards/anastasia/letnie-obrazy/pins/"
        return SAMPLE_PUBLIC_PIDGETS.encode("utf-8"), "application/json; charset=utf-8", url

    img_urls = []

    def fake_fetch_image(url, *, max_bytes=10 * 1024 * 1024, timeout=10):
        img_urls.append(url)
        return png, "image/png"

    monkeypatch.setattr(pin_svc, "_expand_pinit_url", fake_expand_pinit)
    monkeypatch.setattr(pin_svc, "_fetch_public_bytes", fake_public_fetch)
    monkeypatch.setattr(pin_svc, "_fetch_image_bytes", fake_fetch_image)

    # Гарантируем, что OAuth-подключение отсутствует
    auth_client.post("/api/v1/pinterest/disconnect", json={})

    lk = auth_client.post("/api/v1/pinterest/public-links", json={
        "url": "https://pin.it/abc1234",
        "auto_sync": True,
    })
    assert lk.status_code == 200, lk.text
    data = lk.json()
    assert data["source"] == "public_url"
    assert data["board_privacy"] == "PUBLIC"
    assert data["board_name"] == "Льняные & летние образы"
    assert data["board_url"] == "https://www.pinterest.com/anastasia/letnie-obrazy/"
    link_id = data["id"]
    col_id = data["collection_id"]

    # Первая пачка (limit=1) -> has_more=True и апгрейд до 736x
    s1 = auth_client.post(f"/api/v1/pinterest/links/{link_id}/sync", json={"limit": 1})
    assert s1.status_code == 200, s1.text
    assert s1.json()["added"] == 1
    assert s1.json()["has_more"] is True
    assert "/736x/" in img_urls[0]

    # Вторая пачка добирает второй пин
    s2 = auth_client.post(f"/api/v1/pinterest/links/{link_id}/sync", json={"limit": 5})
    assert s2.status_code == 200, s2.text
    assert s2.json()["added"] == 1
    assert s2.json()["has_more"] is False

    # Повторный синк и sync-all без OAuth ничего не дублируют
    s3 = auth_client.post("/api/v1/pinterest/sync-all", json={"force": True})
    assert s3.status_code == 200, s3.text
    assert s3.json()["added"] == 0

    col = auth_client.get(f"/api/v1/collections/{col_id}").json()
    assert len(col["items"]) == 2
    assert col["pinterest_link_id"] == link_id
    assert col["items"][0]["full_url"].endswith("/content")
    assert "variant=thumb" not in col["items"][0]["full_url"]
    assert col["items"][0]["url"] == "https://www.pinterest.com/pin/665969863695650224/"

    # Tombstone: удаление элемента в Swatch не возвращает его при новом синке
    item_id = col["items"][0]["id"]
    assert auth_client.delete(f"/api/v1/collections/{col_id}/items/{item_id}").status_code == 200
    s4 = auth_client.post(f"/api/v1/pinterest/links/{link_id}/sync", json={"limit": 5})
    assert s4.status_code == 200
    assert s4.json()["added"] == 0
    assert len(auth_client.get(f"/api/v1/collections/{col_id}").json()["items"]) == 1

    # Перенесённый в другую идею пин тоже не возвращается
    left_id = auth_client.get(f"/api/v1/collections/{col_id}").json()["items"][0]["id"]
    moved = auth_client.post(f"/api/v1/collections/{col_id}/items/{left_id}/move", json={"new_name": "Из Pinterest"})
    assert moved.status_code == 200, moved.text
    s5 = auth_client.post(f"/api/v1/pinterest/links/{link_id}/sync", json={"limit": 5})
    assert s5.json()["added"] == 0
    assert auth_client.get(f"/api/v1/collections/{col_id}").json()["items"] == []
    back = auth_client.post(f"/api/v1/collections/{moved.json()['id']}/items/{left_id}/move",
                            json={"collection_id": col_id})
    assert back.status_code == 200, back.text

    # Отвязка оставляет Идею и фото на месте
    assert auth_client.delete(f"/api/v1/pinterest/links/{link_id}").status_code == 200
    final_col = auth_client.get(f"/api/v1/collections/{col_id}").json()
    assert final_col["pinterest_link_id"] is None
    assert len(final_col["items"]) == 1


def test_pinit_redirect_stops_at_board_url_without_downloading_html(monkeypatch):
    import urllib.error
    import urllib.request

    seen: list[tuple[str, str]] = []
    target_url = (
        "https://www.pinterest.ru/somovamaximum/"
        "%D0%B2%D1%8B%D0%BA%D1%80%D0%BE%D0%B9%D0%BA%D0%B8-%D0%B8-%D0%B8%D0%B4%D0%B5%D0%B8/"
        "?invite_code=abc"
    )

    class _FakeOpener:
        def open(self, req, timeout=10):
            seen.append((req.get_method(), req.full_url))
            if "pin.it/" in req.full_url:
                raise urllib.error.HTTPError(
                    req.full_url,
                    308,
                    "Permanent Redirect",
                    {"Location": "https://api.pinterest.com/url_shortener/6T87wWryP/redirect/"},
                    None,
                )
            if "api.pinterest.com/url_shortener/" in req.full_url:
                raise urllib.error.HTTPError(
                    req.full_url,
                    302,
                    "Found",
                    {"Location": target_url},
                    None,
                )
            raise AssertionError(f"Should never fetch target board HTML: {req.full_url}")

    monkeypatch.setattr(urllib.request, "build_opener", lambda *_args, **_kw: _FakeOpener())

    resolved = pin_svc._expand_pinit_url("https://pin.it/6T87wWryP")
    assert resolved == target_url
    assert len(seen) == 2
    assert seen[0][0] == "HEAD"
    assert seen[1][0] == "HEAD"


def test_cyrillic_and_share_text_public_board_urls():
    raw_cyr = "https://ru.pinterest.com/somovamaximum/выкройки-и-идеи-для-шитья/"
    encoded = (
        "https://www.pinterest.ru/somovamaximum/"
        "%D0%B2%D1%8B%D0%BA%D1%80%D0%BE%D0%B9%D0%BA%D0%B8-%D0%B8-%D0%B8%D0%B4%D0%B5%D0%B8-"
        "%D0%B4%D0%BB%D1%8F-%D1%88%D0%B8%D1%82%D1%8C%D1%8F/?invite_code=123"
    )
    share_text = f"Посмотри доску «Выкройки» {raw_cyr}"

    r1 = pin_svc.resolve_public_board_url(raw_cyr)
    r2 = pin_svc.resolve_public_board_url(encoded)
    r3 = pin_svc.resolve_public_board_url(share_text)

    assert r1 == r2 == r3
    board_id, board_url, rss_url, fallback_title = r1
    assert board_id == "public:somovamaximum/выкройки-и-идеи-для-шитья"
    assert board_url.isascii() and "%D0%B2%D1%8B%D0%BA%D1%80%D0%BE%D0%B9%D0%BA%D0%B8" in board_url
    assert rss_url.isascii() and rss_url.endswith(".rss")
    assert fallback_title == "Выкройки и идеи для шитья"


def test_pinit_expand_head_200_and_400_fallback_to_get_canonical(monkeypatch):
    import urllib.error
    import urllib.request

    canonical_url = "https://www.pinterest.com/somovamaximum/letnie-obrazy/"

    class _FakeResp:
        def __init__(self, body: bytes):
            self._body = body

        def read(self, n: int = -1) -> bytes:
            return self._body if n < 0 else self._body[:n]

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

    for head_mode in ("200", "400"):
        calls: list[tuple[str, str]] = []

        def _make_opener(mode: str = head_mode, log: list[tuple[str, str]] = calls):
            class _FakeOpener:
                def open(self, req, timeout=10):
                    log.append((req.get_method(), req.full_url))
                    if req.get_method() == "HEAD":
                        if mode == "200":
                            return _FakeResp(b"")
                        raise urllib.error.HTTPError(req.full_url, 400, "Bad Request", {}, None)
                    html_doc = f'<html><head><link href="{canonical_url}" rel="canonical"></head></html>'
                    return _FakeResp(html_doc.encode("utf-8"))

            return _FakeOpener()

        monkeypatch.setattr(urllib.request, "build_opener", lambda *_args, _f=_make_opener, **_kw: _f())

        resolved = pin_svc._expand_pinit_url("https://pin.it/test123")
        assert resolved == canonical_url
        assert [m for m, _ in calls] == ["HEAD", "GET"]


def test_pinit_expand_ua_fallback_and_cookie_forwarding(monkeypatch):
    import http.client
    import http.cookiejar
    import urllib.error
    import urllib.request
    import urllib.response

    target_url = "https://www.pinterest.com/somovamaximum/shityo/"
    seen: list[tuple[str, str, str, str | None]] = []
    real_build_opener = urllib.request.build_opener

    class _FakeHandler(urllib.request.BaseHandler):
        handler_order = 100

        def https_open(self, req):
            ua = req.get_header("User-agent") or ""
            cookie = req.get_header("Cookie")
            seen.append((req.get_method(), req.full_url, ua, cookie))
            if "pin.it/" in req.full_url:
                hdrs = http.client.HTTPMessage()
                hdrs.add_header("Location", "https://api.pinterest.com/url_shortener/abc/redirect/")
                resp = urllib.response.addinfourl(io.BytesIO(b""), hdrs, req.full_url, code=308)
                resp.msg = "Permanent Redirect"
                return resp
            if "api.pinterest.com/url_shortener/" in req.full_url:
                if ua == pin_svc.BROWSER_UA:
                    raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", http.client.HTTPMessage(), None)
                hdrs = http.client.HTTPMessage()
                hdrs.add_header("Location", target_url)
                resp = urllib.response.addinfourl(io.BytesIO(b""), hdrs, req.full_url, code=302)
                resp.msg = "Found"
                return resp
            raise AssertionError(f"Unexpected request: {req.full_url}")

    def fake_build_opener(*handlers):
        assert any(
            isinstance(h, urllib.request.HTTPCookieProcessor)
            and isinstance(h.cookiejar, http.cookiejar.CookieJar)
            for h in handlers
        )
        return real_build_opener(*handlers, _FakeHandler())

    monkeypatch.setattr(urllib.request, "build_opener", fake_build_opener)

    resolved = pin_svc._expand_pinit_url("https://pin.it/abc")
    assert resolved == target_url
    assert any(ua == pin_svc.BROWSER_UA for _, url, ua, _ in seen if "api.pinterest.com" in url)
    assert any(ua == pin_svc.USER_AGENT for _, url, ua, _ in seen if "api.pinterest.com" in url)

    # Проверяем реальный проброс cookie (Set-Cookie -> Cookie) через HTTPCookieProcessor внутри .pinterest.com
    cookie_seen: list[str | None] = []

    class _CookieDomainHandler(urllib.request.BaseHandler):
        handler_order = 100

        def https_open(self, req):
            cookie_seen.append(req.get_header("Cookie"))
            hdrs = http.client.HTTPMessage()
            if "www.pinterest.com/url_shortener/" in req.full_url:
                hdrs.add_header("Location", "https://api.pinterest.com/url_shortener/xyz/redirect/")
                hdrs.add_header("Set-Cookie", "tst=shared99; Domain=.pinterest.com; Path=/")
            else:
                hdrs.add_header("Location", target_url)
            resp = urllib.response.addinfourl(io.BytesIO(b""), hdrs, req.full_url, code=302)
            resp.msg = "Found"
            return resp

    monkeypatch.setattr(
        urllib.request,
        "build_opener",
        lambda *handlers: real_build_opener(*handlers, _CookieDomainHandler()),
    )

    resolved2 = pin_svc._expand_pinit_url("https://www.pinterest.com/url_shortener/xyz/")
    assert resolved2 == target_url
    assert cookie_seen == [None, "tst=shared99"]


def test_pinterest_public_board_rss_fallback_drops_broken_e1_links_and_dedups_legacy(
    auth_client,
    unconfigured_pinterest,
    monkeypatch,
):
    import hashlib

    from app.database.models import PinterestBoardLink, PinterestSyncedPin

    rss_with_e1 = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Тестовая доска</title>
    <description></description>
    <item>
      <title>Сломанная ссылка</title>
      <link>https://www.pinterest.com/pin/e1_AfqPShxw0-7FDZNk9kOerVSWHIX/</link>
      <description>&lt;img src=&quot;https://i.pinimg.com/236x/aa/bb/cc/aabbcc.jpg&quot;&gt;</description>
    </item>
    <item>
      <title>Нормальная ссылка</title>
      <link>https://www.pinterest.com/pin/123456789/</link>
      <description>&lt;img src=&quot;https://i.pinimg.com/474x/dd/ee/ff/ddeeff.jpg&quot;&gt;</description>
    </item>
  </channel>
</rss>
"""
    _, _, parsed = pin_svc.parse_public_board_rss(rss_with_e1)
    assert len(parsed) == 2
    assert parsed[0]["pin_url"] == ""
    assert parsed[1]["pin_url"] == "https://www.pinterest.com/pin/123456789/"

    # Проверяем fallback с pidgets на RSS при ошибке pidgets
    calls: list[str] = []

    def fake_fetch_fallback(url, *, max_bytes=6 * 1024 * 1024, timeout=12):
        calls.append(url)
        if "/v3/pidgets/" in url:
            raise RuntimeError("pidgets unavailable")
        assert url.endswith(".rss")
        return rss_with_e1.encode("utf-8"), "text/xml; charset=utf-8", url

    monkeypatch.setattr(pin_svc, "_fetch_public_bytes", fake_fetch_fallback)
    title, _, items = pin_svc.fetch_public_board_pins("https://www.pinterest.com/anastasia/letnie-obrazy/")
    assert title == "Тестовая доска"
    assert len(items) == 2
    assert items[0]["pin_url"] == ""
    assert items[1]["pin_url"] == "https://www.pinterest.com/pin/123456789/"
    assert any("/v3/pidgets/" in u for u in calls)
    assert any(u.endswith(".rss") for u in calls)

    # Проверяем дедупликацию по legacy_pin_id (старый SHA-256 хэш из RSS) при повторной синхронизации через pidgets
    png = _make_png_bytes()
    monkeypatch.setattr(
        pin_svc,
        "_fetch_public_bytes",
        lambda url, *, max_bytes=6 * 1024 * 1024, timeout=12: (
            SAMPLE_PUBLIC_PIDGETS.encode("utf-8"),
            "application/json",
            url,
        ),
    )
    monkeypatch.setattr(
        pin_svc,
        "_fetch_image_bytes",
        lambda url, *, max_bytes=10 * 1024 * 1024, timeout=10: (png, "image/png"),
    )

    lk = auth_client.post(
        "/api/v1/pinterest/public-links",
        json={"url": "https://www.pinterest.com/anastasia/legacy-dedup/", "auto_sync": True},
    )
    assert lk.status_code == 200, lk.text
    link_id = lk.json()["id"]
    col_id = lk.json()["collection_id"]

    # Симулируем, что первый пин уже был импортирован ранее через RSS со старым SHA-256 pin_id
    legacy_hash = hashlib.sha256(
        b"https://i.pinimg.com/736x/aa/bb/cc/aabbcc.jpg"
    ).hexdigest()[:24]
    with SessionLocal() as db:
        link_row = db.get(PinterestBoardLink, uuid.UUID(link_id))
        db.add(PinterestSyncedPin(user_id=link_row.user_id, link_id=link_row.id, pin_id=legacy_hash))
        db.commit()

    sync_res = auth_client.post(f"/api/v1/pinterest/links/{link_id}/sync", json={"limit": 10})
    assert sync_res.status_code == 200, sync_res.text
    assert sync_res.json()["added"] == 1
    assert sync_res.json()["skipped"] == 1
    col = auth_client.get(f"/api/v1/collections/{col_id}").json()
    assert len(col["items"]) == 1
    assert col["items"][0]["url"] == "https://www.pinterest.com/pin/665969863695646691/"


def test_pinterest_background_sync_worker_completes_batches_and_endpoints_queue(
    auth_client,
    unconfigured_pinterest,
    monkeypatch,
):
    from app.database.models import PinterestBoardLink
    from app.services import pinterest_worker as worker

    png = _make_png_bytes()
    monkeypatch.setattr(
        pin_svc,
        "_fetch_public_bytes",
        lambda url, *, max_bytes=6 * 1024 * 1024, timeout=12: (
            SAMPLE_PUBLIC_PIDGETS.encode("utf-8"),
            "application/json",
            url,
        ),
    )
    monkeypatch.setattr(
        pin_svc,
        "_fetch_image_bytes",
        lambda url, *, max_bytes=10 * 1024 * 1024, timeout=10: (png, "image/png"),
    )

    lk = auth_client.post(
        "/api/v1/pinterest/public-links",
        json={"url": "https://www.pinterest.com/anastasia/bg-worker-test/", "auto_sync": True},
    )
    assert lk.status_code == 200, lk.text
    link_id = lk.json()["id"]
    col_id = lk.json()["collection_id"]
    link_uuid = uuid.UUID(link_id)

    # Имитируем многопачечный sync_board_to_completion (limit=1 -> 2 пачки по 1 пину)
    monkeypatch.setattr(worker, "BATCH_LIMIT", 1)
    added = worker.sync_board_to_completion(link_uuid, max_batches=5)
    assert added == 2
    assert worker.is_link_syncing(link_uuid) is False

    with SessionLocal() as db:
        row = db.get(PinterestBoardLink, link_uuid)
        assert row is not None and row.last_synced_at is not None

    cols = auth_client.get("/api/v1/collections").json()
    target_col = next(c for c in cols if c["id"] == col_id)
    assert target_col["pinterest_syncing"] is False
    col_detail = auth_client.get(f"/api/v1/collections/{col_id}").json()
    assert col_detail["pinterest_syncing"] is False

    # Имитируем запущенный воркер и проверяем неблокирующую постановку в очередь
    from app.api import routes as api_routes

    queued_calls: list[uuid.UUID] = []
    monkeypatch.setattr(api_routes, "is_worker_running", lambda: True)
    monkeypatch.setattr(api_routes, "enqueue_board_sync", lambda lid: (queued_calls.append(lid) or True))
    monkeypatch.setattr(api_routes, "enqueue_boards_sync", lambda lids: (queued_calls.extend(lids) or len(lids)))

    r_single = auth_client.post(
        f"/api/v1/pinterest/links/{link_id}/sync",
        json={"background": True},
    )
    assert r_single.status_code == 200, r_single.text
    assert r_single.json()["queued"] is True
    assert r_single.json()["sync_in_progress"] is True
    assert link_uuid in queued_calls

    queued_calls.clear()
    r_all = auth_client.post(
        "/api/v1/pinterest/sync-all",
        json={"force": True, "background": True},
    )
    assert r_all.status_code == 200, r_all.text
    assert r_all.json()["queued"] >= 1
    assert r_all.json()["sync_in_progress"] is True
    assert link_uuid in queued_calls


def test_cleanup_broken_e1_migration_logic(tmp_path):
    import os
    import subprocess
    import sys

    from sqlalchemy import create_engine, text

    db_file = tmp_path / "mig_test.db"
    db_url = f"sqlite:///{db_file}"
    env = {**os.environ, "DATABASE_URL": db_url}
    backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    # Доходим до ревизии ДО миграции очистки
    subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "a1b2c3d4e5f6"],
        cwd=backend_dir,
        env=env,
        check=True,
    )

    eng = create_engine(db_url)
    uid = uuid.uuid4().hex
    cid = uuid.uuid4().hex
    lid = uuid.uuid4().hex
    m_bad1 = uuid.uuid4().hex
    m_bad2 = uuid.uuid4().hex
    m_good = uuid.uuid4().hex
    m_manual = uuid.uuid4().hex
    with eng.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, username, password_hash, display_name, version) "
                "VALUES (:id, 'wife', 'hash', 'Wife', 1)"
            ),
            {"id": uid},
        )
        for mid in (m_bad1, m_bad2, m_good, m_manual):
            conn.execute(
                text(
                    "INSERT INTO media_assets (id, user_id, filename, thumb_filename, original_name, "
                    "mime, kind, width, height, size_bytes, owner_type, owner_id, sort_order) "
                    "VALUES (:id, :uid, 'f.jpg', 't.jpg', 'f.jpg', 'image/jpeg', 'image', "
                    "100, 100, 10, 'collection', :cid, 0)"
                ),
                {"id": mid, "uid": uid, "cid": cid},
            )
        conn.execute(
            text(
                "INSERT INTO collections (id, user_id, name, description, tags, cover_media_id, archived, version) "
                "VALUES (:id, :uid, 'Выкройки', '', '[]', :cover, 0, 1)"
            ),
            {"id": cid, "uid": uid, "cover": m_bad1},
        )
        conn.execute(
            text(
                "INSERT INTO pinterest_board_links (id, user_id, board_id, board_name, board_privacy, "
                "board_url, collection_id, auto_sync, last_synced_at, last_sync_count, last_error) "
                "VALUES (:id, :uid, 'public:wife/test', 'Test', 'PUBLIC', "
                "'https://www.pinterest.com/wife/test/', :cid, 1, '2026-12-30 08:00:00', 25, '')"
            ),
            {"id": lid, "uid": uid, "cid": cid},
        )
        items_seed = [
            (uuid.uuid4().hex, m_bad1, "https://www.pinterest.com/pin/e1_Abc123/", 0),
            (uuid.uuid4().hex, m_bad2, "https://www.pinterest.com/pin/e1_Def456/", 1),
            (uuid.uuid4().hex, m_good, "https://www.pinterest.com/pin/123456789/", 2),
            (uuid.uuid4().hex, m_manual, "", 3),
        ]
        for iid, mid, url, order in items_seed:
            conn.execute(
                text(
                    "INSERT INTO collection_items (id, user_id, collection_id, kind, media_id, "
                    "url, title, text, sort_order) "
                    "VALUES (:id, :uid, :cid, 'media', :mid, :url, '', '', :ord)"
                ),
                {"id": iid, "uid": uid, "cid": cid, "mid": mid, "url": url, "ord": order},
            )
        for pid in ("deadbeef1234567890abcdef", "123456789"):
            conn.execute(
                text(
                    "INSERT INTO pinterest_synced_pins (id, user_id, link_id, pin_id) "
                    "VALUES (:id, :uid, :lid, :pid)"
                ),
                {"id": uuid.uuid4().hex, "uid": uid, "lid": lid, "pid": pid},
            )

    # Применяем b2c3d4e5f6a7
    subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=backend_dir,
        env=env,
        check=True,
    )

    with eng.begin() as conn:
        remaining_urls = [
            r[0]
            for r in conn.execute(
                text("SELECT url FROM collection_items ORDER BY sort_order")
            ).fetchall()
        ]
        assert remaining_urls == ["https://www.pinterest.com/pin/123456789/", ""]
        cover = conn.execute(text("SELECT cover_media_id FROM collections")).scalar_one()
        assert cover is None
        remaining_pins = [
            r[0]
            for r in conn.execute(text("SELECT pin_id FROM pinterest_synced_pins")).fetchall()
        ]
        assert remaining_pins == ["123456789"]
        last_synced, last_count = conn.execute(
            text("SELECT last_synced_at, last_sync_count FROM pinterest_board_links")
        ).one()
        assert last_synced is None
        assert last_count == 0
    eng.dispose()


def test_collections_inspiration_feed_pagination_filter_and_dimensions(auth_client, unconfigured_pinterest):
    png = _make_png_bytes()
    col_a = auth_client.post("/api/v1/collections", json={"name": "Летние платья"}).json()["id"]
    col_b = auth_client.post("/api/v1/collections", json={"name": "Зимние пальто"}).json()["id"]
    col_arch = auth_client.post("/api/v1/collections", json={"name": "Архивная доска"}).json()["id"]

    # Добавляем 2 фото в col_a, 1 фото в col_b, 1 фото в архивную и 1 заметку (не должна попасть в ленту)
    def _add_photo(col_id: str, title: str, url: str = "") -> str:
        up = auth_client.post(
            f"/api/v1/media/upload?owner_type=collection&owner_id={col_id}",
            files={"file": ("pin.png", png, "image/png")},
        )
        assert up.status_code == 200, up.text
        mid = up.json()["id"]
        ci = auth_client.post(
            f"/api/v1/collections/{col_id}/items",
            json={"kind": "media", "media_id": mid, "title": title, "url": url},
        )
        assert ci.status_code == 200, ci.text
        return ci.json()["id"]

    item_a1 = _add_photo(col_a, "Сарафан изо льна", "https://www.pinterest.com/pin/111222333/")
    _add_photo(col_a, "Блуза с воланами")
    _add_photo(col_b, "Шерстяное пальто")
    _add_photo(col_arch, "Скрытое фото")
    note_res = auth_client.post(f"/api/v1/collections/{col_a}/items", json={"kind": "note", "text": "Заметка"})
    assert note_res.status_code == 200
    assert auth_client.delete(f"/api/v1/collections/{col_arch}").status_code == 200

    # Полная лента (без архивных и без заметок)
    p1 = auth_client.get("/api/v1/collections/feed?page=1&page_size=2")
    assert p1.status_code == 200, p1.text
    d1 = p1.json()
    assert d1["total"] >= 3
    assert len(d1["items"]) == 2
    assert d1["has_more"] is True
    for it in d1["items"]:
        assert it["thumb_url"].endswith("?v=2&variant=thumb")
        assert it["full_url"].endswith("/content")
        assert it["width"] == 64 and it["height"] == 80
        assert it["collection_name"] != "Архивная доска"

    all_feed = auth_client.get("/api/v1/collections/feed?page=1&page_size=100").json()
    assert all(it["collection_id"] != col_arch for it in all_feed["items"])
    assert all(it["collection_id"] in (col_a, col_b) for it in all_feed["items"] if it["title"] in ("Сарафан изо льна", "Блуза с воланами", "Шерстяное пальто"))

    # Фильтр по доске
    only_b = auth_client.get(f"/api/v1/collections/feed?collection_id={col_b}").json()
    assert only_b["total"] == 1
    assert only_b["items"][0]["title"] == "Шерстяное пальто"

    # Регистронезависимый поиск по кириллице (заголовок и имя доски)
    by_title = auth_client.get("/api/v1/collections/feed?q=сарафан").json()
    assert any(it["id"] == item_a1 for it in by_title["items"])
    by_board = auth_client.get("/api/v1/collections/feed?q=ПАЛЬТО").json()
    assert any(it["collection_id"] == col_b for it in by_board["items"])

    # Детальная карточка идеи возвращает width/height
    col_detail = auth_client.get(f"/api/v1/collections/{col_a}").json()
    media_rows = [it for it in col_detail["items"] if it["kind"] == "media"]
    assert len(media_rows) == 2
    assert all(it["width"] == 64 and it["height"] == 80 for it in media_rows)


def test_pinterest_worker_real_thread_wakes_and_syncs_in_background(
    auth_client,
    unconfigured_pinterest,
    monkeypatch,
):
    import time

    from app.database.models import PinterestBoardLink
    from app.services import pinterest_worker as worker

    png = _make_png_bytes()
    monkeypatch.setattr(
        pin_svc,
        "_fetch_public_bytes",
        lambda url, *, max_bytes=6 * 1024 * 1024, timeout=12: (
            SAMPLE_PUBLIC_PIDGETS.encode("utf-8"),
            "application/json",
            url,
        ),
    )
    monkeypatch.setattr(
        pin_svc,
        "_fetch_image_bytes",
        lambda url, *, max_bytes=10 * 1024 * 1024, timeout=10: (png, "image/png"),
    )

    lk = auth_client.post(
        "/api/v1/pinterest/public-links",
        json={"url": "https://www.pinterest.com/anastasia/real-thread-test/", "auto_sync": True},
    )
    assert lk.status_code == 200, lk.text
    link_id = lk.json()["id"]
    col_id = lk.json()["collection_id"]
    link_uuid = uuid.UUID(link_id)

    worker.start_pinterest_worker()
    try:
        status_resp = auth_client.get("/api/v1/pinterest/status")
        assert status_resp.status_code == 200
        assert status_resp.json()["worker_running"] is True
        assert status_resp.json()["sync_interval_minutes"] == 30

        assert worker.enqueue_board_sync(link_uuid) is True

        deadline = time.monotonic() + 5.0
        synced = False
        while time.monotonic() < deadline:
            with SessionLocal() as db:
                row = db.get(PinterestBoardLink, link_uuid)
                if row and row.last_synced_at is not None:
                    synced = True
                    break
            time.sleep(0.05)
        assert synced is True, "Background worker thread did not sync board within 5s"
        assert worker.is_link_syncing(link_uuid) is False

        col = auth_client.get(f"/api/v1/collections/{col_id}").json()
        assert len(col["items"]) == 2
    finally:
        worker.stop_pinterest_worker()
