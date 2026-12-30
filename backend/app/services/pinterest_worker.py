"""Событийный фоновый воркер синхронизации нескольких досок Pinterest."""
from __future__ import annotations

import logging
import threading
import time
import uuid
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.core.config import get_settings
from app.database.models import Collection, PinterestBoardLink, PinterestConnection
from app.database.session import SessionLocal
from app.services.inventory import aware
from app.services.pinterest import is_configured as pinterest_is_configured
from app.services.pinterest import is_public_board_link, sync_board_link, sync_public_board_link

logger = logging.getLogger("swatch.pinterest.worker")

PERIODIC_INTERVAL_SECONDS = 1800
STALE_AFTER_SECONDS = 1500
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
                logger.info(
                    "Pinterest background sync done link=%s board=%r added=%d skipped=%d",
                    link.id,
                    board_name,
                    total_added,
                    total_skipped,
                )
                return total_added
            except Exception as exc:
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
        with _lock:
            _active_ids.discard(link_id)


def _enqueue_due_boards(*, only_unsynced: bool = False) -> int:
    now = datetime.now(UTC)
    stale_before = now - timedelta(seconds=STALE_AFTER_SECONDS)
    try:
        with SessionLocal() as db:
            rows = db.execute(
                select(PinterestBoardLink)
                .join(Collection, Collection.id == PinterestBoardLink.collection_id)
                .where(PinterestBoardLink.auto_sync.is_(True), ~Collection.archived)
                .order_by(PinterestBoardLink.last_synced_at.asc().nullsfirst())
            ).scalars().all()
            due_ids = [
                lk.id
                for lk in rows
                if lk.last_synced_at is None
                or (not only_unsynced and aware(lk.last_synced_at) < stale_before)
            ]
    except Exception as exc:
        logger.warning("Pinterest background sweep error: %s", exc)
        return 0
    if not due_ids:
        return 0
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
    initial = _enqueue_due_boards(only_unsynced=False)
    logger.info(
        "Pinterest background worker started (interval=%ds, stale=%ds, due=%d)",
        PERIODIC_INTERVAL_SECONDS,
        STALE_AFTER_SECONDS,
        initial,
    )
    last_sweep = time.monotonic()
    while not _stop.is_set():
        _wake.clear()
        next_id = _pop_next_link_id()
        if next_id is not None:
            sync_board_to_completion(next_id)
            _stop.wait(0.25)
            continue
        now_m = time.monotonic()
        if now_m - last_sweep >= PERIODIC_INTERVAL_SECONDS:
            last_sweep = now_m
            queued = _enqueue_due_boards(only_unsynced=False)
            logger.info("Pinterest periodic sweep queued %d due board(s)", queued)
            continue
        remaining = max(1.0, min(60.0, PERIODIC_INTERVAL_SECONDS - (now_m - last_sweep)))
        with _lock:
            has_work = bool(_queued_ids)
        if has_work:
            continue
        _wake.wait(timeout=remaining)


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
