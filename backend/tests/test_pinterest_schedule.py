"""Расписание фоновой сверки: частота по активности доски и паузы после ошибок."""
import threading
import urllib.error
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.core.errors import ApiError
from app.database.models import PinterestBoardLink, PinterestSyncedPin
from app.database.session import SessionLocal
from app.services import pinterest as pin_svc
from app.services import pinterest_worker as worker

NEVER = datetime.min.replace(tzinfo=UTC)


@pytest.fixture(autouse=True)
def clean_state(monkeypatch):
    monkeypatch.setattr(worker, "_failures", {})
    monkeypatch.setattr(worker, "_paused_until", NEVER)
    monkeypatch.setattr(worker, "_queued_ids", set())
    monkeypatch.setattr(worker, "_stop", threading.Event())


@pytest.fixture
def board(auth_client):
    col = auth_client.post("/api/v1/collections", json={"name": "Доска"}).json()
    me = auth_client.get("/api/v1/auth/me").json()
    with SessionLocal() as db:
        link = PinterestBoardLink(
            user_id=uuid.UUID((me.get("user") or me)["id"]), board_id=f"public:{uuid.uuid4()}", board_name="Доска",
            board_url="https://www.pinterest.com/a/b/", collection_id=uuid.UUID(col["id"]),
        )
        db.add(link)
        db.commit()
        return link.id


def is_due(link_id, *, synced: timedelta, new_pin: timedelta) -> bool:
    now = datetime.now(UTC)
    with SessionLocal() as db:
        link = db.get(PinterestBoardLink, link_id)
        link.last_synced_at = now - synced
        db.query(PinterestSyncedPin).filter_by(link_id=link_id).delete()
        db.add(PinterestSyncedPin(user_id=link.user_id, link_id=link_id, pin_id="1", created_at=now - new_pin))
        db.commit()
    worker._queued_ids.clear()
    worker._enqueue_due_boards()
    return link_id in worker._queued_ids


@pytest.mark.parametrize(("new_pin", "every"), [
    (timedelta(hours=2), timedelta(minutes=10)),
    (timedelta(days=3), timedelta(minutes=30)),
    (timedelta(days=20), timedelta(hours=2)),
    (timedelta(days=90), timedelta(hours=6)),
])
def test_quiet_boards_are_checked_less_often(board, new_pin, every):
    minute = timedelta(minutes=1)
    assert not is_due(board, synced=every - minute, new_pin=new_pin)
    assert is_due(board, synced=every + minute, new_pin=new_pin)


def fail_with(monkeypatch, code):
    def boom(url, **_):
        raise urllib.error.HTTPError(url, code, "x", {}, None)
    monkeypatch.setattr(pin_svc, "_fetch_public_bytes", boom)


def test_failures_back_off_only_that_board(board, monkeypatch):
    fail_with(monkeypatch, 404)
    now = datetime.now(UTC)
    for minutes in (10, 20, 40):
        worker.sync_board_to_completion(board)
        assert not worker.auto_sync_allowed(board, now + timedelta(minutes=minutes - 1))
        assert worker.auto_sync_allowed(board, now + timedelta(minutes=minutes + 1))
    assert worker.auto_sync_allowed(uuid.uuid4(), now)
    assert not is_due(board, synced=timedelta(days=1), new_pin=timedelta(hours=1))


def test_rate_limit_pauses_every_board(board, monkeypatch):
    fail_with(monkeypatch, 429)
    with pytest.raises(ApiError) as exc:
        pin_svc.fetch_public_board_pins("https://www.pinterest.com/a/b/")
    assert exc.value.code == "pinterest_rate_limited"
    worker.sync_board_to_completion(board)
    now = datetime.now(UTC)
    assert not worker.auto_sync_allowed(uuid.uuid4(), now)
    assert worker.auto_sync_allowed(uuid.uuid4(), now + timedelta(minutes=31))
