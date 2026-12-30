"""Тесты совместимости унаследованных sha256$-паролей и Alembic-миграций."""
from __future__ import annotations

import hashlib
import os
import subprocess
import sys
import tempfile
import uuid

from sqlalchemy import select

from app.core.security import needs_rehash, verify_password
from app.database.models import User
from app.database.session import SessionLocal


def _make_legacy_hash(password: str, salt: str = "legacy-salt-123") -> str:
    digest = hashlib.sha256(f"{salt}:{password}".encode()).hexdigest()
    return f"sha256${salt}${digest}"


def test_legacy_sha256_password_verify_and_argon2_upgrade(auth_client):
    legacy_pw = "atelier-pass-2026"
    legacy_hash = _make_legacy_hash(legacy_pw)
    assert verify_password(legacy_hash, legacy_pw) is True
    assert verify_password(legacy_hash, "wrong-password") is False
    assert needs_rehash(legacy_hash) is True

    uname = f"legacy_user_{uuid.uuid4().hex[:6]}"
    with SessionLocal() as db:
        u = User(username=uname, password_hash=legacy_hash, display_name="Legacy User")
        db.add(u)
        db.commit()

    # Логин со старым sha256$ должен пройти и прозрачно перехешировать в Argon2
    r = auth_client.post("/api/v1/auth/login", json={"username": uname, "password": legacy_pw})
    assert r.status_code == 200, r.text

    with SessionLocal() as db:
        fresh = db.execute(select(User).where(User.username == uname)).scalar_one()
        assert fresh.password_hash.startswith("$argon2")
        assert verify_password(fresh.password_hash, legacy_pw) is True
        assert needs_rehash(fresh.password_hash) is False

    # Восстанавливаем сессию основного owner-пользователя и его CSRF-заголовок
    auth_client.post("/api/v1/auth/login", json={"username": "owner", "password": "secret-password"})
    auth_client.headers["X-CSRF-Token"] = auth_client.cookies.get("swatch_csrf")


def test_alembic_upgrade_head_on_fresh_sqlite():
    with tempfile.TemporaryDirectory() as d:
        env = dict(os.environ)
        env["DATABASE_URL"] = f"sqlite:///{d}/fresh.db"
        res = subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=os.path.dirname(os.path.dirname(__file__)),
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        assert res.returncode == 0, res.stderr + res.stdout
