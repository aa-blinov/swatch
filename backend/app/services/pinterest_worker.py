"""Событийный фоновый воркер синхронизации нескольких досок Pinterest."""
from __future__ import annotations

import logging
import random
import threading
import time
import uuid
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select

from app.core.config import get_settings
from app.database.models import (
    Collection,
    PinterestBoardLink,
    PinterestConnection,
    PinterestSyncedPin,
)
from app.database.session import SessionLocal
from app.services.inventory import aware
from app.services.pinterest import is_configured as pinterest_is_configured
from app.services.pinterest import is_public_board_link, sync_board_link, sync_public_board_link

logger = logging.getLogger("swatch.pinterest.worker")

SWEEP_SECONDS = 60
# Как часто сверять доску, если последний новый пин появился не раньше, чем столько времени назад
INTERVALS = (
    (timedelta(days=1), timedelta(minutes=10)),
    (timedelta(days=7), timedelta(minutes=30)),
    (timedelta(days=30), timedelta(hours=2)),
)
MAX_INTERVAL = timedelta(hours=6)
RETRY_AFTER = timedelta(minutes=10)
RATE_LIMIT_PAUSE = timedelta(minutes=30)
BOARD_PAUSE_SECONDS = (1.0, 3.0)
MAX_BATCHES_PER_BOARD = 10
BATCH_LIMIT = 25

_lock = threading.Lock()
_wake = threading.Event()
_stop = threading.Event()
_started = False
_thread: threading.Thread | None = None
_queued_ids: set[uuid.UUID] = set()
_active_ids: set[uuid.UUID] = set()
_link_locks: dict[uuid.UUID, threading.Lock] = {}
# ponytail: паузы живут в памяти, после перезапуска каждая доска получает одну лишнюю попытку
_failures: dict[uuid.UUID, tuple[int, datetime]] = {}
_paused_until = datetime.min.replace(tzinfo=UTC)


def sync_interval(last_new_pin_at: datetime, now: datetime) -> timedelta:
    quiet = now - aware(last_new_pin_at)
    return next((every for age, every in INTERVALS if quiet < age), MAX_INTERVAL)


def auto_sync_allowed(link_id: uuid.UUID, now: datetime) -> bool:
    """Нет ли паузы: общей, когда Pinterest ограничил запросы, или у доски после ошибок."""
    with _lock:
        failed = _failures.get(link_id)
        return now >= _paused_until and (failed is None or now >= failed[1])


def _note_result(link_id: uuid.UUID, *, ok: bool, rate_limited: bool) -> None:
    global _paused_until
    now = datetime.now(UTC)
    with _lock:
        if ok:
            _failures.pop(link_id, None)
            return
        count = _failures.get(link_id, (0, now))[0] + 1
        _failures[link_id] = (count, now + min(MAX_INTERVAL, RETRY_AFTER * 2 ** min(count - 1, 10)))
        if rate_limited:
            _paused_until = now + RATE_LIMIT_PAUSE


def get_link_lock(link_id: uuid.UUID) -> threading.Lock:
    with _lock:
        lk = _link_locks.get(link_id)
        if lk is None:
            lk = threading.Lock()
            _link_locks[link_id] = lk
        return lk


def is_worker_running() -> bool:
    with _lock:
        return _started and not _stop.is_set() and _thread is not None and _thread.is_alive()


def is_link_syncing(link_id: uuid.UUID) -> bool:
    with _lock:
        return link_id in _queued_ids or link_id in _active_ids


def enqueue_board_sync(link_id: uuid.UUID) -> bool:
    if not is_worker_running():
        return False
    with _lock:
        _queued_ids.add(link_id)
    logger.info("Pinterest background worker enqueued 1 board(s) link=%s", link_id)
    _wake.set()
    return True


def enqueue_boards_sync(link_ids: Iterable[uuid.UUID]) -> int:
    if not is_worker_running():
        return 0
    ids = list(dict.fromkeys(link_ids))
    if not ids:
        return 0
    with _lock:
        _queued_ids.update(ids)
    logger.info("Pinterest background worker enqueued %d board(s)", len(ids))
    _wake.set()
    return len(ids)


def sync_board_to_completion(link_id: uuid.UUID, *, max_batches: int = MAX_BATCHES_PER_BOARD) -> int:
    link_lock = get_link_lock(link_id)
    with _lock:
        _queued_ids.discard(link_id)
        _active_ids.add(link_id)
    ok = rate_limited = False
    try:
        with link_lock, SessionLocal() as db:
            link = db.get(PinterestBoardLink, link_id)
            if not link:
                return 0
            col = db.get(Collection, link.collection_id)
            if not col or col.archived:
                return 0
            settings = get_settings()
            is_public = is_public_board_link(link)
            conn = None
            if not is_public:
                if not pinterest_is_configured(settings):
                    return 0
                conn = db.execute(
                    select(PinterestConnection).where(PinterestConnection.user_id == link.user_id)
                ).scalar_one_or_none()
                if not conn:
                    return 0

            board_name = link.board_name
            total_added = 0
            total_skipped = 0
            try:
                for _ in range(max_batches):
                    if _stop.is_set():
                        break
                    if is_public:
                        res = sync_public_board_link(db, link.user_id, link, limit=BATCH_LIMIT)
                    else:
                        assert conn is not None
                        res = sync_board_link(db, link.user_id, conn, link, settings, limit=BATCH_LIMIT)
                    total_added += int(res.get("added") or 0)
                    total_skipped += int(res.get("skipped") or 0)
                    if not res.get("has_more"):
                        break
                link.last_sync_count = total_added
                db.commit()
                ok = True
                logger.info(
                    "Pinterest background sync done link=%s board=%r added=%d skipped=%d",
                    link.id,
                    board_name,
                    total_added,
                    total_skipped,
                )
                return total_added
            except Exception as exc:
                rate_limited = getattr(exc, "code", "") == "pinterest_rate_limited"
                logger.warning("Pinterest background sync failed link=%s: %s", link_id, exc)
                try:
                    db.rollback()
                    fresh_link = db.get(PinterestBoardLink, link_id)
                    if fresh_link:
                        fresh_link.last_error = str(exc)[:240]
                        fresh_link.updated_at = datetime.now(UTC)
                        db.commit()
                except Exception:
                    db.rollback()
                return 0
    finally:
        _note_result(link_id, ok=ok, rate_limited=rate_limited)
        with _lock:
            _active_ids.discard(link_id)


def _enqueue_due_boards() -> int:
    now = datetime.now(UTC)
    last_new_pin = func.coalesce(
        select(func.max(PinterestSyncedPin.created_at))
        .where(PinterestSyncedPin.link_id == PinterestBoardLink.id)
        .scalar_subquery(),
        PinterestBoardLink.created_at,
    )
    try:
        with SessionLocal() as db:
            rows = db.execute(
                select(PinterestBoardLink.id, PinterestBoardLink.last_synced_at, last_new_pin)
                .join(Collection, Collection.id == PinterestBoardLink.collection_id)
                .where(PinterestBoardLink.auto_sync.is_(True), ~Collection.archived)
            ).all()
    except Exception as exc:
        logger.warning("Pinterest background sweep error: %s", exc)
        return 0
    due_ids = [
        link_id
        for link_id, synced_at, new_pin_at in rows
        if (synced_at is None or now - aware(synced_at) >= sync_interval(new_pin_at, now))
        and auto_sync_allowed(link_id, now)
    ]
    with _lock:
        _queued_ids.update(due_ids)
    return len(due_ids)


def _pop_next_link_id() -> uuid.UUID | None:
    with _lock:
        if not _queued_ids:
            return None
        return _queued_ids.pop()


def _worker_loop() -> None:
    if _stop.wait(1.0):
        return
    logger.info("Pinterest background worker started (due=%d)", _enqueue_due_boards())
    last_sweep = time.monotonic()
    while not _stop.is_set():
        _wake.clear()
        next_id = _pop_next_link_id()
        if next_id is not None:
            try:
                sync_board_to_completion(next_id)
            except Exception:  # база перезапускается: поток должен её дождаться, а не умереть
                logger.exception("Pinterest background sync crashed link=%s", next_id)
            _stop.wait(random.uniform(*BOARD_PAUSE_SECONDS))
            continue
        remaining = SWEEP_SECONDS - (time.monotonic() - last_sweep)
        if remaining > 0:
            _wake.wait(timeout=remaining)
            continue
        last_sweep = time.monotonic()
        queued = _enqueue_due_boards()
        if queued:
            logger.info("Pinterest sweep queued %d due board(s)", queued)


def start_pinterest_worker() -> None:
    global _started, _thread
    with _lock:
        if _started and not _stop.is_set() and _thread is not None and _thread.is_alive():
            return
        _started = True
        _stop.clear()
        _wake.clear()
        t = threading.Thread(target=_worker_loop, daemon=True, name="pinterest-auto-sync")
        _thread = t
    t.start()


def stop_pinterest_worker(timeout: float = 2.0) -> None:
    global _started, _thread
    with _lock:
        t = _thread
        _stop.set()
        _wake.set()
    if t is not None and t.is_alive():
        t.join(timeout=timeout)
    with _lock:
        _started = False
        _thread = None
        _queued_ids.clear()
