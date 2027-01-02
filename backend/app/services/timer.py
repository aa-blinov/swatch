"""Таймер: источник истины — accumulated_seconds + (now - started_at)."""
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import err
from app.database.models import Project, WorkSession, WorkStage
from app.services.inventory import aware
from app.services.orders import mark_started


def elapsed_seconds(session: WorkSession, now: datetime | None = None) -> int:
    now = now or datetime.now(UTC)
    if session.status == "completed":
        return int(session.duration_seconds or session.accumulated_seconds or 0)
    total = int(session.accumulated_seconds or 0)
    if session.status == "running" and session.started_at:
        delta = int((now - aware(session.started_at)).total_seconds())
        total += max(0, delta)  # защита от скачка системного времени назад
    return total


def active_session(db: Session, user_id: uuid.UUID) -> WorkSession | None:
    return db.execute(select(WorkSession).where(
        WorkSession.user_id == user_id,
        WorkSession.status.in_(["running", "paused"])).order_by(WorkSession.created_at.desc())).scalars().first()


def moment(at: datetime | None) -> datetime:
    """Время события с телефона. Часы у него могут спешить: позже «сейчас» работа начаться не могла."""
    now = datetime.now(UTC)
    return min(aware(at), now) if at else now


def _rate_for(db: Session, user_id, project: Project, override: Decimal | None) -> Decimal | None:
    if override is not None:
        return override
    if project.hourly_rate is not None:
        return Decimal(project.hourly_rate)
    from app.database.models import UserSettings
    s = db.execute(select(UserSettings).where(UserSettings.user_id == user_id)).scalar_one_or_none()
    return Decimal(s.hourly_rate) if s and s.hourly_rate is not None else None


def check_worked_at(at: datetime | None) -> datetime | None:
    """Когда работали: прошлое или сегодня. Сутки запаса на разницу часовых поясов."""
    at = aware(at) if at else None
    if at and at > datetime.now(UTC) + timedelta(days=1):
        raise err("invalid_date", "Дата работы ещё не наступила")
    return at


def start_session(db: Session, *, user_id, project: Project, stage_id=None,
                  hourly_rate=None, at: datetime | None = None) -> WorkSession:
    existing = active_session(db, user_id)
    if existing:
        raise err("active_session_exists",
                  "Таймер уже идёт. Остановите его перед запуском нового.", 409)
    now = moment(at)
    stage_name = ""
    if stage_id:
        stage = db.get(WorkStage, stage_id)
        if stage and stage.user_id == user_id:
            stage_name = stage.name
    session = WorkSession(
        user_id=user_id, project_id=project.id, stage_id=stage_id, stage_name=stage_name,
        status="running", started_at=now, hourly_rate=_rate_for(db, user_id, project, hourly_rate),
        source="timer", created_at=now)  # день работы, а не день, когда появилась сеть
    db.add(session)
    db.flush()
    mark_started(db, project)
    return session


def pause_session(db: Session, session: WorkSession, at: datetime | None = None) -> WorkSession:
    if session.status != "running":
        raise err("invalid_session_state", "Таймер уже на паузе или остановлен", 409)
    now = moment(at)
    session.accumulated_seconds = elapsed_seconds(session, now)
    session.started_at = None
    session.status = "paused"
    session.version += 1
    db.flush()
    return session


def resume_session(db: Session, session: WorkSession, at: datetime | None = None) -> WorkSession:
    if session.status != "paused":
        raise err("invalid_session_state", "Продолжить можно только таймер на паузе", 409)
    session.started_at = moment(at)
    session.status = "running"
    session.version += 1
    db.flush()
    return session


def complete_session(db: Session, session: WorkSession, at: datetime | None = None) -> WorkSession:
    if session.status == "completed":
        return session
    now = moment(at)
    session.duration_seconds = elapsed_seconds(session, now)
    session.accumulated_seconds = session.duration_seconds
    session.started_at = None
    session.ended_at = now
    session.status = "completed"
    session.version += 1
    db.flush()
    return session


def change_stage(db: Session, *, user_id, session: WorkSession, stage_id) -> WorkSession:
    complete_session(db, session)
    project = db.get(Project, session.project_id)
    return start_session(db, user_id=user_id, project=project, stage_id=stage_id,
                         hourly_rate=session.hourly_rate)


def manual_session(db: Session, *, user_id, project: Project, duration_seconds: int,
                   stage_id=None, hourly_rate=None, comment="",
                   at: datetime | None = None) -> WorkSession:
    if duration_seconds <= 0:
        raise err("invalid_duration", "Длительность должна быть больше нуля")
    stage_name = ""
    if stage_id:
        stage = db.get(WorkStage, stage_id)
        if stage and stage.user_id == user_id:
            stage_name = stage.name
    now = check_worked_at(at) or datetime.now(UTC)
    session = WorkSession(
        user_id=user_id, project_id=project.id, stage_id=stage_id, stage_name=stage_name,
        status="completed", started_at=now - timedelta(seconds=duration_seconds),
        ended_at=now, accumulated_seconds=duration_seconds, duration_seconds=duration_seconds,
        hourly_rate=_rate_for(db, user_id, project, hourly_rate), source="manual", comment=comment,
        created_at=now)
    db.add(session)
    db.flush()
    mark_started(db, project)
    return session


def labor_cost(session: WorkSession, now: datetime | None = None) -> Decimal | None:
    if session.hourly_rate is None:
        return None
    secs = elapsed_seconds(session, now)
    return (Decimal(secs) / Decimal(3600) * Decimal(session.hourly_rate))
