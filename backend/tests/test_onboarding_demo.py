"""Тесты онбординга, режима работы и 1-клик учебного примера."""
from pathlib import Path

from app.core.config import get_settings


def test_new_user_onboarding_defaults_and_settings_validation(client):
    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as c:
        reg = c.post(
            "/api/v1/auth/register",
            json={"username": "new_seamstress", "password": "secret-password-123"},
        )
        assert reg.status_code == 200, reg.text
        c.headers.update({"X-CSRF-Token": c.cookies.get("swatch_csrf")})

        me = c.get("/api/v1/auth/me")
        assert me.status_code == 200
        s = me.json()["settings"]
        assert s["onboarding_done"] is False
        assert s["work_mode"] == "both"
        assert s["demo_ids"] is None

        bad = c.patch("/api/v1/settings", json={"work_mode": "invalid"})
        assert bad.status_code == 400

        ok = c.patch(
            "/api/v1/settings",
            json={"work_mode": "self", "onboarding_done": True, "currency": "RUB", "hourly_rate": "800"},
        )
        assert ok.status_code == 200
        patched = ok.json()
        assert patched["work_mode"] == "self"
        assert patched["onboarding_done"] is True
        assert patched["currency"] == "RUB"

        boot = c.get("/api/v1/bootstrap?include_materials=1")
        assert boot.status_code == 200
        prog = boot.json()["onboarding_progress"]
        assert prog == {
            "has_materials": False,
            "has_projects": False,
            "has_collections": False,
            "has_hourly_rate": True,
        }


def test_demo_seed_idempotent_and_safe_cleanup(auth_client):
    # Создаём личный материал пользователя — удаление примера не должно его тронуть
    own_mat = auth_client.post(
        "/api/v1/materials/quick",
        json={"name": "Личный хлопок", "material_type": "fabric", "unit": "m", "qty": 2, "unit_cost": 1000},
    )
    assert own_mat.status_code == 200
    own_mat_id = own_mat.json()["id"]

    own_proj = auth_client.post(
        "/api/v1/projects",
        json={"name": "Личная рубашка", "project_type": "Рубашка", "status": "in_progress"},
    )
    assert own_proj.status_code == 200
    own_proj_id = own_proj.json()["id"]

    # Ставим валюту RUB со ставкой часа 800 — демо-проект должен унаследовать ставку без предупреждения о неполном расчёте
    assert auth_client.patch("/api/v1/settings", json={"currency": "RUB", "hourly_rate": "800"}).status_code == 200

    seed1 = auth_client.post("/api/v1/onboarding/demo", json={"lang": "ru"})
    assert seed1.status_code == 200, seed1.text
    demo_ids = seed1.json()["demo_ids"]
    assert demo_ids["material_id"]
    assert demo_ids["project_id"]
    assert demo_ids["collection_id"]
    assert demo_ids["pattern_id"]
    assert len(demo_ids["media_ids"]) == 2

    # Повторный вызов идемпотентен
    seed2 = auth_client.post("/api/v1/onboarding/demo", json={"lang": "ru"})
    assert seed2.status_code == 200
    assert seed2.json()["demo_ids"] == demo_ids

    # Проверяем реальную себестоимость демо-проекта и медиафайл
    proj = auth_client.get(f"/api/v1/projects/{demo_ids['project_id']}")
    assert proj.status_code == 200
    cost = proj.json()["cost"]
    assert cost["has_unknown_costs"] is False
    assert float(cost["planned_total"]) == 5875.0
    assert float(cost["actual_total"]) > 0

    me = auth_client.get("/api/v1/auth/me").json()
    media_root: Path = get_settings().media_dir / me["id"]
    assert media_root.exists()
    files_before = list(media_root.iterdir())
    assert len(files_before) >= 2

    # Удаляем пример — исчезают только демо-записи и демо-файлы
    clr = auth_client.delete("/api/v1/onboarding/demo")
    assert clr.status_code == 200, clr.text
    assert clr.json()["cleared"] is True
    assert clr.json()["settings"]["demo_ids"] is None

    assert auth_client.get(f"/api/v1/materials/{demo_ids['material_id']}").status_code == 404
    assert auth_client.get(f"/api/v1/projects/{demo_ids['project_id']}").status_code == 404
    assert auth_client.get(f"/api/v1/collections/{demo_ids['collection_id']}").status_code == 404
    pats = auth_client.get("/api/v1/patterns").json()
    assert all(p["id"] != demo_ids["pattern_id"] for p in pats)

    # Личные записи пользователя остались нетронутыми
    assert auth_client.get(f"/api/v1/materials/{own_mat_id}").status_code == 200
    assert auth_client.get(f"/api/v1/projects/{own_proj_id}").status_code == 200

    # Повторный DELETE — безопасный no-op
    clr2 = auth_client.delete("/api/v1/onboarding/demo")
    assert clr2.status_code == 200
    assert clr2.json()["cleared"] is False
