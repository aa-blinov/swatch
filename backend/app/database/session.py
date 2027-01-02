import uuid

from sqlalchemy import create_engine, event, inspect, select, text
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.core.errors import err

_settings = get_settings()
_is_sqlite = _settings.database_url.startswith("sqlite")
_engine_kwargs: dict = {"pool_pre_ping": True}
if _is_sqlite:
    _engine_kwargs["connect_args"] = {"check_same_thread": False}
else:
    _engine_kwargs.update(pool_size=10, max_overflow=20, pool_recycle=1800)
engine = create_engine(_settings.database_url, **_engine_kwargs)

if _is_sqlite:
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=FULL")
        cursor.execute("PRAGMA cache_size=-16000")
        cursor.execute("PRAGMA temp_store=MEMORY")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


@event.listens_for(SessionLocal, "before_flush")
def _check_refs(db, _ctx, _instances) -> None:
    """Ссылка на запись чужой мастерской или на несуществующую не попадёт в базу, откуда бы она ни пришла."""
    seen = {(o.__tablename__, o.id): o.user_id for o in db.new if getattr(o, "user_id", None) and getattr(o, "id", None)}
    for obj in [*db.new, *db.dirty]:
        user_id = getattr(obj, "user_id", None)
        if user_id is None:
            continue
        for fk in obj.__table__.foreign_keys:
            value = getattr(obj, fk.parent.name)
            target = fk.column.table
            if value is None or "user_id" not in target.c:
                continue
            if not inspect(obj).attrs[fk.parent.name].history.has_changes():
                continue
            ref = (target.name, uuid.UUID(str(value)))
            if ref not in seen:
                seen[ref] = db.execute(select(target.c.user_id).where(target.c.id == ref[1])).scalar_one_or_none()
            if seen[ref] != user_id:
                raise err("not_found", "Запись не найдена", 404)


def lock_workshop(db, user_id) -> None:
    """Записи одной мастерской идут по очереди: иначе два телефона разом спишут одну ткань или потеряют оплату.
    Отпускается вместе с транзакцией. В SQLite пишет и так кто-то один."""
    if not _is_sqlite:
        db.execute(text("SET LOCAL lock_timeout = '15s'"))
        db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:u, 0))"), {"u": str(user_id)})


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
