"""Тесты редактирования завершённого изделия, пересчёта снимка и защиты от дублей."""
from conftest import make_material, make_project


def test_edit_completed_project_materials_and_snapshot(auth_client):
    fab1 = make_material(auth_client, name="Лён для правки", qty="5", unit_cost="4000")
    fab2 = make_material(auth_client, name="Шёлк для правки", qty="3", unit_cost="5000")
    p = make_project(auth_client, "Платье готовое")

    pm1 = auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": fab1["id"], "planned_qty": "2", "unit": "m",
    })
    assert pm1.status_code == 200, pm1.text
    pm1_id = pm1.json()["id"]

    # Резервируем, чтобы проверить безопасное отвязывание исторических резервов при удалении
    res = auth_client.post("/api/v1/reservations", json={
        "project_id": p["id"], "material_id": fab1["id"], "qty": "2", "unit": "m",
        "project_material_id": pm1_id,
    })
    assert res.status_code == 200, res.text

    comp = auth_client.post(f"/api/v1/projects/{p['id']}/complete", json={
        "consumptions": [{
            "material_id": fab1["id"],
            "project_material_id": pm1_id,
            "actual_qty": "2",
            "unit": "m",
        }],
    })
    assert comp.status_code == 200, comp.text
    assert comp.json()["cost_snapshot"]["total_cost"] == 8000.0
    m1_after_comp = auth_client.get(f"/api/v1/materials/{fab1['id']}").json()
    assert m1_after_comp["actual_qty"] == 3.0
    assert m1_after_comp["all_cuts"][0]["remaining_length_mm"] == 3000

    # Добавляем второй материал на уже завершённое изделие и сразу списываем 1 м
    pm2 = auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": fab2["id"], "planned_qty": "1", "unit": "m",
    })
    assert pm2.status_code == 200, pm2.text
    pm2_id = pm2.json()["id"]
    cons2 = auth_client.post(f"/api/v1/projects/{p['id']}/consumptions", json={
        "material_id": fab2["id"], "project_material_id": pm2_id, "actual_qty": "1", "unit": "m",
    })
    assert cons2.status_code == 200, cons2.text

    detail = auth_client.get(f"/api/v1/projects/{p['id']}").json()
    assert detail["cost_snapshot"]["total_cost"] == 13000.0
    assert detail["cost_snapshot"]["breakdown"]["actual_materials"] == 13000.0

    # Удаляем первый материал из завершённого изделия: нет FK-ошибки, 2 м возвращаются на склад, отрез восстановлен
    deleted = auth_client.delete(f"/api/v1/projects/{p['id']}/materials/{pm1_id}")
    assert deleted.status_code == 200, deleted.text

    m1_restored = auth_client.get(f"/api/v1/materials/{fab1['id']}").json()
    assert m1_restored["actual_qty"] == 5.0
    assert m1_restored["all_cuts"][0]["remaining_length_mm"] == 5000
    assert m1_restored["all_cuts"][0]["status"] == "active"

    detail_after = auth_client.get(f"/api/v1/projects/{p['id']}").json()
    assert detail_after["cost_snapshot"]["total_cost"] == 5000.0
    assert len(detail_after["materials"]) == 1
    assert detail_after["materials"][0]["id"] == pm2_id


def test_manual_time_on_completed_project_updates_snapshot(auth_client):
    p = make_project(auth_client, "Жакет со временем")
    comp = auth_client.post(f"/api/v1/projects/{p['id']}/complete", json={"consumptions": []})
    assert comp.status_code == 200, comp.text
    assert comp.json()["cost_snapshot"]["total_cost"] == 0.0

    # Добавляем 90 минут вручную со ставкой 3000 ₸/ч → 4500 ₸
    s = auth_client.post("/api/v1/work-sessions/manual", json={
        "project_id": p["id"], "duration_seconds": 5400, "hourly_rate": "3000",
    })
    assert s.status_code == 200, s.text
    sid = s.json()["id"]
    detail = auth_client.get(f"/api/v1/projects/{p['id']}").json()
    assert detail["cost_snapshot"]["total_cost"] == 4500.0

    # Правим до 120 минут → 6000 ₸
    upd = auth_client.patch(f"/api/v1/work-sessions/{sid}", json={"duration_seconds": 7200})
    assert upd.status_code == 200, upd.text
    detail = auth_client.get(f"/api/v1/projects/{p['id']}").json()
    assert detail["cost_snapshot"]["total_cost"] == 6000.0

    # Удаляем запись → 0 ₸
    rm = auth_client.delete(f"/api/v1/work-sessions/{sid}")
    assert rm.status_code == 200, rm.text
    detail = auth_client.get(f"/api/v1/projects/{p['id']}").json()
    assert detail["cost_snapshot"]["total_cost"] == 0.0


def test_prevent_duplicate_project_materials(auth_client):
    fab = make_material(auth_client, name="Сатин без дублей", qty="4", unit_cost="2500")
    p = make_project(auth_client, "Блузка без дублей")

    first = auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": fab["id"], "planned_qty": "1.5", "unit": "m",
    })
    assert first.status_code == 200, first.text

    # Повторный идентичный клик (double-tap) идемпотентно возвращает ту же строку
    retry = auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": fab["id"], "planned_qty": "1.5", "unit": "m",
    })
    assert retry.status_code == 200, retry.text
    assert retry.json()["id"] == first.json()["id"]

    # Попытка добавить тот же материал с другим количеством возвращает 409
    dup = auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": fab["id"], "planned_qty": "2.5", "unit": "m",
    })
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "duplicate_project_material"

    detail = auth_client.get(f"/api/v1/projects/{p['id']}").json()
    assert len(detail["materials"]) == 1

    # Идея: повторное добавление материала идемпотентно, to-project не дублирует
    col = auth_client.post("/api/v1/collections", json={"name": "Идея без дублей"}).json()
    it1 = auth_client.post(f"/api/v1/collections/{col['id']}/items", json={
        "kind": "material", "ref_id": fab["id"],
    })
    it2 = auth_client.post(f"/api/v1/collections/{col['id']}/items", json={
        "kind": "material", "ref_id": fab["id"],
    })
    assert it1.status_code == 200 and it2.status_code == 200
    assert it1.json()["id"] == it2.json()["id"]

    p2 = auth_client.post(f"/api/v1/collections/{col['id']}/to-project", json={})
    assert p2.status_code == 200, p2.text
    p2_detail = auth_client.get(f"/api/v1/projects/{p2.json()['id']}").json()
    assert len(p2_detail["materials"]) == 1


def test_complete_again_after_return_to_work(auth_client):
    p = make_project(auth_client, "Платье на доработку")
    url = f"/api/v1/projects/{p['id']}"
    first = auth_client.post(f"{url}/complete", json={"consumptions": []})
    assert first.status_code == 200, first.text
    assert auth_client.patch(url, json={"status": "in_progress"}).status_code == 200
    auth_client.post(f"{url}/expenses", json={"name": "Молния", "amount": "700", "currency": "KZT"})
    second = auth_client.post(f"{url}/complete", json={"consumptions": []})
    assert second.status_code == 200, second.text
    assert second.json()["project"]["status"] == "completed"
    assert float(second.json()["cost_snapshot"]["total_cost"]) == 700
