"""Тесты совместимости sha256$-паролей Cloudflare, D1-импорта и Alembic-миграций."""
from __future__ import annotations

import hashlib
import os
import subprocess
import sys
import tempfile
import uuid
from decimal import Decimal

from sqlalchemy import select

from app.core.config import get_settings
from app.core.security import needs_rehash, verify_password
from app.database.models import Category, Material, MaterialBatch, Order, User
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

    uname = f"cf_user_{uuid.uuid4().hex[:6]}"
    with SessionLocal() as db:
        u = User(username=uname, password_hash=legacy_hash, display_name="CF User")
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


def test_d1_migration_endpoint_guards_conversions_and_media(client, monkeypatch, tmp_path):
    # Без MIGRATION_TOKEN эндпоинт возвращает 404
    monkeypatch.delenv("MIGRATION_TOKEN", raising=False)
    get_settings.cache_clear()
    try:
        r404 = client.post("/api/v1/admin/migrate-from-d1/db", json={"tables": {}})
        assert r404.status_code == 404
    finally:
        get_settings.cache_clear()

    # С MIGRATION_TOKEN проверяем 403 при неверном заголовке
    monkeypatch.setenv("MIGRATION_TOKEN", "secret-mig-token")
    monkeypatch.setenv("MEDIA_DIR", str(tmp_path / "media"))
    get_settings.cache_clear()
    try:
        r403 = client.post(
            "/api/v1/admin/migrate-from-d1/db",
            headers={"X-Migration-Token": "wrong"},
            json={"tables": {}},
        )
        assert r403.status_code == 403

        uid = str(uuid.uuid4())
        parent_cat = str(uuid.uuid4())
        child_cat = str(uuid.uuid4())
        mat_id = str(uuid.uuid4())
        batch_id = str(uuid.uuid4())
        order_id = str(uuid.uuid4())

        payload = {
            "tables": {
                "users": [{
                    "id": uid,
                    "username": f"mig_{uuid.uuid4().hex[:6]}",
                    "email": "",
                    "password_hash": _make_legacy_hash("pw123456"),
                    "display_name": "Анастасия",
                    "created_at": "2026-12-01T10:00:00Z",
                    "version": 1,
                }],
                # Дочерняя категория специально поставлена РАНЬШЕ родительской!
                "categories": [
                    {"id": child_cat, "user_id": uid, "name": "Шёлк", "parent_id": parent_cat, "sort_order": 1, "archived": 0, "version": 1},
                    {"id": parent_cat, "user_id": uid, "name": "Ткани", "parent_id": None, "sort_order": 0, "archived": 0, "version": 1},
                ],
                "materials": [{
                    "id": mat_id,
                    "user_id": uid,
                    "category_id": child_cat,
                    "name": "Лён шалфейный",
                    "material_type": "fabric",
                    "base_unit": "m",
                    "colors": '["шалфейный"]',
                    "tags": '["лето"]',
                    "decatized": 1,
                    "archived": 0,
                    "created_at": "2026-12-02T10:00:00.000Z",
                    "updated_at": "2026-12-02T10:00:00.000Z",
                    "version": 1,
                }],
                "material_batches": [{
                    "id": batch_id,
                    "user_id": uid,
                    "material_id": mat_id,
                    "qty_received": 5.5,
                    "unit": "m",
                    "unit_cost": 420000,  # 4200.00 ₸ в тиинах!
                    "currency": "KZT",
                    "supplier": "Магазин",
                    "purchased_at": "2026-12-02T10:00:00Z",
                    "comment": "",
                    "idempotency_key": "",
                    "created_at": "2026-12-02T10:00:00Z",
                }],
                "orders": [{
                    "id": order_id,
                    "user_id": uid,
                    "client_name": "Динара",
                    "contact": "+7 777",
                    "description": "Платье",
                    "status": "in_work",
                    "total_price": 3600000,  # 36000.00 ₸
                    "prepayment": 1000000,   # 10000.00 ₸
                    "currency": "KZT",
                    "notes": "",
                    "archived": 0,
                    "created_at": "2026-12-03T10:00:00Z",
                    "updated_at": "2026-12-03T10:00:00Z",
                    "version": 1,
                }],
            }
        }
        headers = {"X-Migration-Token": "secret-mig-token"}
        r1 = client.post("/api/v1/admin/migrate-from-d1/db", headers=headers, json=payload)
        assert r1.status_code == 200, r1.text
        assert r1.json()["inserted"]["materials"] == 1
        assert r1.json()["inserted"]["categories"] == 2

        # Повторный импорт идемпотентен
        r2 = client.post("/api/v1/admin/migrate-from-d1/db", headers=headers, json=payload)
        assert r2.status_code == 200
        assert r2.json()["inserted"]["materials"] == 0

        with SessionLocal() as db:
            m = db.get(Material, uuid.UUID(mat_id))
            assert m.colors == ["шалфейный"]
            assert m.decatized is True
            b = db.get(MaterialBatch, uuid.UUID(batch_id))
            assert b.unit_cost == Decimal("4200.0000")
            assert b.idempotency_key is None
            o = db.get(Order, uuid.UUID(order_id))
            assert o.total_price == Decimal("36000.0000")
            assert o.prepayment == Decimal("10000.0000")
            cc = db.get(Category, uuid.UUID(child_cat))
            assert cc.parent_id == uuid.UUID(parent_cat)

        # Защита от path traversal в media
        bad_m = client.post(
            f"/api/v1/admin/migrate-from-d1/media?user_id={uid}&filename=../evil.bin",
            headers=headers,
            content=b"bad",
        )
        assert bad_m.status_code == 400

        ok_m = client.post(
            f"/api/v1/admin/migrate-from-d1/media?user_id={uid}&filename=photo.webp",
            headers=headers,
            content=b"fake-webp-bytes",
        )
        assert ok_m.status_code == 200
        assert (tmp_path / "media" / uid / "photo.webp").read_bytes() == b"fake-webp-bytes"
    finally:
        get_settings.cache_clear()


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
