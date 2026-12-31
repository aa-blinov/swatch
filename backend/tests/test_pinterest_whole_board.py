"""Доска целиком: добор старых пинов из ленты сайта без дублей, новые пины в начале доски."""
import json
import uuid

import pytest
from test_pinterest_oauth import _make_png_bytes

from app.database.models import Collection, PinterestBoardLink
from app.database.session import SessionLocal
from app.services import pinterest as pin_svc


def _url(n: int, size: str) -> dict:
    return {"url": f"https://i.pinimg.com/{size}/aa/bb/cc/pic{n}.jpg"}


@pytest.fixture
def board(auth_client, monkeypatch):
    """Доска, где пины заданы номерами: больше номер, новее пин. Виджет видит три последних."""
    col = auth_client.post("/api/v1/collections", json={"name": "Доска"}).json()
    me = auth_client.get("/api/v1/auth/me").json()
    with SessionLocal() as db:
        link = PinterestBoardLink(
            user_id=uuid.UUID((me.get("user") or me)["id"]), board_id=f"public:{uuid.uuid4()}", board_name="Доска",
            board_url="https://www.pinterest.com/a/b/", collection_id=uuid.UUID(col["id"]),
        )
        db.add(link)
        db.commit()
        link_id = link.id

    class Board:
        def __init__(self):
            self.pins = [1, 2, 3, 4, 5]
            self.feed_calls = 0
            self.feed_down = False

        def fetch(self, url, **_):
            if "/v3/pidgets/" in url:
                body = {"data": {"board": {"name": "Доска", "id": "77", "pin_count": len(self.pins)}, "pins": [
                    {"id": str(1000 + n), "images": {"236x": _url(n, "236x"), "564x": _url(n, "564x")}}
                    for n in sorted(self.pins, reverse=True)[:3]]}}
            else:
                assert url.startswith("https://www.pinterest.com/resource/BoardFeedResource/get/?")
                self.feed_calls += 1
                if self.feed_down:
                    raise OSError("403")
                # Порядок в ленте свой, номера каждый раз другие, среди пинов бывает реклама и подсказки
                body = {"resource_response": {"bookmark": None, "data": [
                    {"type": "story", "title": {"format": "x"}},
                    {"type": "pin", "is_promoted": True, "images": {"736x": _url(99, "736x")}},
                    *({"type": "pin", "id": f"e1_{uuid.uuid4().hex}", "title": "",
                       "created_at": f"Thu, {n:02d} Jan 2026 10:00:00 +0000",
                       "images": {"736x": _url(n, "736x")}} for n in self.pins)]}}
            return json.dumps(body).encode(), "application/json", url

        def sync(self, limit=25):
            with SessionLocal() as db:
                link = db.get(PinterestBoardLink, link_id)
                return pin_svc.sync_public_board_link(db, link.user_id, link, limit=limit)

        def order(self):
            return [int(it["title"][3:]) for it in auth_client.get(f"/api/v1/collections/{col['id']}").json()["items"]]

        def updated_at(self):
            with SessionLocal() as db:
                return db.get(Collection, uuid.UUID(col["id"])).updated_at

    b = Board()
    real_parse = pin_svc.parse_public_board_pidgets

    def parse_with_names(text, **kw):
        title, desc, items = real_parse(text, **kw)
        for it in items:
            it["title"] = it["candidates"][0].rsplit("/", 1)[1].removesuffix(".jpg")
        return title, desc, items

    monkeypatch.setattr(pin_svc, "parse_public_board_pidgets", parse_with_names)
    monkeypatch.setattr(pin_svc, "_fetch_public_bytes", b.fetch)
    monkeypatch.setattr(pin_svc, "_fetch_image_bytes", lambda url, **_: (_make_png_bytes(), "image/png"))
    monkeypatch.setattr(pin_svc, "_whole_board_seen", {})
    return b


def test_first_import_takes_whole_board_newest_first(board):
    assert board.sync(limit=2)["has_more"] is True
    assert board.sync(limit=2)["has_more"] is True
    assert board.sync(limit=2)["has_more"] is False
    assert board.order() == [5, 4, 3, 2, 1]


def test_new_pins_go_first_and_nothing_is_duplicated(board):
    board.sync()
    before = board.updated_at()
    board.pins = [1, 2, 3, 4, 5, 6, 7]
    assert board.sync()["added"] == 2
    assert board.order() == [7, 6, 5, 4, 3, 2, 1]
    assert board.updated_at() > before
    assert board.sync()["added"] == 0


def test_old_pin_moved_to_board_goes_first(board):
    board.pins = [1, 3, 4, 5]
    board.sync()
    board.pins = [1, 2, 3, 4, 5]
    assert board.sync()["added"] == 1
    assert board.order() == [2, 5, 4, 3, 1]


def test_board_linked_before_gets_its_older_pins_below(board):
    board.feed_down = True  # так доски импортировались раньше: только последние пины
    board.sync()
    assert board.order() == [5, 4, 3]
    board.feed_down = False
    assert board.sync()["added"] == 2
    assert board.order() == [5, 4, 3, 2, 1]


def test_whole_board_is_not_reloaded_until_it_changes(board):
    for _ in range(3):
        board.sync()
    assert board.feed_calls == 1
    board.pins = [1, 2, 3, 4, 5, 6]
    board.sync()
    assert board.feed_calls == 2
