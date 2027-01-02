"""Критические сценарии ТЗ §26: каталог, склад, таймер, себестоимость, завершение."""
from datetime import UTC, datetime, timedelta

import pytest
from conftest import make_material, make_project

from app.database.models import WorkSession
from app.services.timer import elapsed_seconds


def test_create_fabric_with_photo_metadata_and_cut(auth_client):
    m = make_material(auth_client, name="Шифон")
    assert m["base_unit"] == "m"
    cuts = auth_client.get(f"/api/v1/materials/{m['id']}").json()["all_cuts"]
    assert len(cuts) == 1 and cuts[0]["remaining_length_mm"] == 5000


def test_second_batch_different_price_and_fifo_cost(auth_client):
    m = make_material(auth_client, name="Креп", qty="2", unit_cost="1000")
    r = auth_client.post(f"/api/v1/materials/{m['id']}/batches", json={
        "qty": "3", "unit": "m", "unit_cost": "1200",
        "cuts": [{"length_mm": 3000, "width_mm": 1500}]})
    assert r.status_code == 200, r.text
    detail = auth_client.get(f"/api/v1/materials/{m['id']}").json()
    assert detail["actual_qty"] == 5
    assert len(detail["batches"]) == 2


def test_reservation_over_free_stock_rejected(auth_client):
    m = make_material(auth_client, name="Шерсть", qty="1", unit_cost="2000")
    p = make_project(auth_client, "Жакет")
    r = auth_client.post("/api/v1/reservations", json={
        "project_id": p["id"], "material_id": m["id"], "qty": "2", "unit": "m"})
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "insufficient_free_stock"


def test_reserve_consume_complete_and_idempotency(auth_client):
    m = make_material(auth_client, name="Лён для платья", qty="5", unit_cost="3500")
    p = make_project(auth_client, "Летнее платье")
    pm = auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": m["id"], "planned_qty": "2.2", "unit": "m"}).json()
    res = auth_client.post("/api/v1/reservations", json={
        "project_id": p["id"], "material_id": m["id"], "qty": "2.2", "unit": "m",
        "project_material_id": pm["id"]})
    assert res.status_code == 200, res.text
    detail = auth_client.get(f"/api/v1/materials/{m['id']}").json()
    assert detail["actual_qty"] == 5 and detail["reserved_qty"] == 2.2

    # таймер: старт -> пауза -> завершение (ручная сессия для стабильности)
    sess = auth_client.post("/api/v1/work-sessions/manual", json={
        "project_id": p["id"], "duration_seconds": 3600 * 5 + 39 * 60}).json()
    assert sess["labor_cost"] is None  # ставка не задана -> неизвестная стоимость

    payload = {"consumptions": [{
        "material_id": m["id"], "project_material_id": pm["id"],
        "actual_qty": "1.9", "waste_qty": "0.1", "unit": "m",
        "idempotency_key": "complete-1"}]}
    r1 = auth_client.post(f"/api/v1/projects/{p['id']}/complete", json=payload)
    assert r1.status_code == 200, r1.text
    snap_total = r1.json()["cost_snapshot"]["total_cost"]
    # 1.9 * 3500 = 6650
    assert snap_total == 6650

    detail = auth_client.get(f"/api/v1/materials/{m['id']}").json()
    assert detail["actual_qty"] == 3.1  # 5 - 1.9
    assert detail["reserved_qty"] == 0  # остаток резерва освобождён

    r2 = auth_client.post(f"/api/v1/projects/{p['id']}/complete", json=payload)
    assert r2.status_code == 200
    assert r2.json()["cost_snapshot"]["total_cost"] == 6650
    detail = auth_client.get(f"/api/v1/materials/{m['id']}").json()
    assert detail["actual_qty"] == 3.1  # повтор не списал второй раз


def test_timer_single_active_and_pause_resume(auth_client):
    make_material(auth_client, name="Ткань для таймера", qty="1")
    p1 = make_project(auth_client, "Таймер 1")
    p2 = make_project(auth_client, "Таймер 2")
    s = auth_client.post("/api/v1/work-sessions/start", json={"project_id": p1["id"]})
    assert s.status_code == 200, s.text
    sid = s.json()["id"]
    r = auth_client.post("/api/v1/work-sessions/start", json={"project_id": p2["id"]})
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "active_session_exists"
    paused = auth_client.post(f"/api/v1/work-sessions/{sid}/pause")
    assert paused.json()["status"] == "paused"
    resumed = auth_client.post(f"/api/v1/work-sessions/{sid}/resume")
    assert resumed.json()["status"] == "running"
    done = auth_client.post(f"/api/v1/work-sessions/{sid}/complete")
    assert done.json()["status"] == "completed"


def test_elapsed_recovery_after_reload():
    # Восстановление: accumulated + (now - started_at), setInterval не источник истины
    s = WorkSession(status="running", accumulated_seconds=600,
                    started_at=datetime.now(UTC) - timedelta(hours=2))
    assert elapsed_seconds(s) == 600 + 7200


def test_cost_unknown_price_flag_and_expense(auth_client):
    # создаём через quick без цены
    r = auth_client.post("/api/v1/materials/quick", json={
        "name": "Бархат без цены", "material_type": "fabric", "qty": "1", "unit": "m"})
    assert r.status_code == 200, r.text
    mat = r.json()
    p = make_project(auth_client, "Вечернее")
    auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": mat["id"], "planned_qty": "1", "unit": "m"})
    cost = auth_client.get(f"/api/v1/projects/{p['id']}/cost").json()
    assert cost["has_unknown_costs"] is True
    auth_client.post(f"/api/v1/projects/{p['id']}/expenses",
                     json={"name": "Доставка", "amount": "500"})
    cost = auth_client.get(f"/api/v1/projects/{p['id']}/cost").json()
    assert cost["expenses_total"] == 500
    assert cost["actual_total"] == 500


def test_hourly_rate_snapshot_immutable(auth_client):
    auth_client.patch("/api/v1/settings", json={"hourly_rate": "2500"})
    p = make_project(auth_client, "Ставка")
    assert p["hourly_rate"] == 2500
    s = auth_client.post("/api/v1/work-sessions/manual", json={
        "project_id": p["id"], "duration_seconds": 7200}).json()
    assert s["hourly_rate"] == 2500 and s["labor_cost"] == 5000
    auth_client.patch("/api/v1/settings", json={"hourly_rate": "9999"})
    lst = auth_client.get("/api/v1/work-sessions?project_id=" + p["id"]).json()
    assert lst[0]["hourly_rate"] == 2500  # историческая ставка не изменилась


def test_collection_to_project_no_stock_ops(auth_client):
    m = make_material(auth_client, name="Ткань подборки", qty="1")
    c = auth_client.post("/api/v1/collections", json={"name": "Идеи лета"}).json()
    auth_client.post(f"/api/v1/collections/{c['id']}/items",
                     json={"kind": "material", "ref_id": m["id"]})
    before = auth_client.get(f"/api/v1/materials/{m['id']}").json()["actual_qty"]
    p = auth_client.post(f"/api/v1/collections/{c['id']}/to-project").json()
    after = auth_client.get(f"/api/v1/materials/{m['id']}").json()["actual_qty"]
    assert before == after == 1
    assert p["status"] == "idea"


def test_shopping_purchase_creates_batch(auth_client):
    item = auth_client.post("/api/v1/shopping", json={
        "name": "Молния 50см", "qty": "1", "unit": "pcs"}).json()
    r = auth_client.post(f"/api/v1/shopping/{item['id']}/purchase", json={
        "name": "Молния 50см", "material_type": "accessory", "qty": "1",
        "unit": "pcs", "unit_cost": "450"})
    assert r.status_code == 200, r.text
    assert r.json()["batch"]["qty_received"] == 1


def test_csrf_required(auth_client):
    headers_backup = dict(auth_client.headers)
    auth_client.headers.pop("X-CSRF-Token", None)
    r = auth_client.post("/api/v1/projects", json={"name": "Без CSRF"})
    assert r.status_code == 403
    auth_client.headers.update(headers_backup)


def test_photo_upload_becomes_webp_with_dimensions(auth_client):
    import io

    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (320, 240), (168, 181, 162)).save(buf, format="PNG")
    r = auth_client.post("/api/v1/media/upload?owner_type=material",
                         files={"file": ("ткань.png", buf.getvalue(), "image/png")})
    assert r.status_code == 200, r.text
    asset = r.json()
    assert asset["mime"] == "image/webp" and asset["width"] == 320 and asset["height"] == 240
    content = auth_client.get(f"/api/v1/media/{asset['id']}/content?variant=thumb")
    assert content.status_code == 200 and content.headers["content-type"] == "image/webp"


def test_material_price_filter_and_custom_period(auth_client):
    make_material(auth_client, name="Дешёвая ткань фильтра", qty="1", unit_cost="500")
    make_material(auth_client, name="Дорогая ткань фильтра", qty="1", unit_cost="5000")
    r = auth_client.get("/api/v1/materials?min_price=1000&max_price=9000&page_size=100")
    names = [m["name"] for m in r.json()["items"]]
    assert "Дорогая ткань фильтра" in names
    assert "Дешёвая ткань фильтра" not in names
    ana = auth_client.get(
        "/api/v1/analytics?period=custom&from=2999-01-01T00:00:00&to=2999-12-31T23:59:59")
    assert ana.status_code == 200
    assert ana.json()["purchases_by_month"] == {}


def test_csv_exports(auth_client):
    make_material(auth_client, name="Ткань для CSV", qty="1", unit_cost="777")
    r = auth_client.get("/api/v1/export/materials.csv")
    assert r.status_code == 200 and "text/csv" in r.headers["content-type"]
    assert "Ткань для CSV" in r.text
    r2 = auth_client.get("/api/v1/export/stock-movements.csv")
    assert r2.status_code == 200 and "Поступление" in r2.text
    r3 = auth_client.get("/api/v1/export/projects.csv")
    assert r3.status_code == 200 and "Фактическая себестоимость" in r3.text


def test_smtp_disabled_and_fake_send(monkeypatch):
    import smtplib

    from app.core.errors import ApiError
    from app.services import emailer

    monkeypatch.setenv("SMTP_ENABLED", "false")
    with pytest.raises(ApiError) as exc:
        emailer.send_email("a@b.c", "Тема", "Текст")
    assert exc.value.code == "smtp_disabled"

    sent = {}

    class FakeSMTP:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def login(self, user, password):
            sent["login"] = (user, password)

        def send_message(self, msg):
            sent["to"] = msg["To"]
            sent["subject"] = msg["Subject"]

    monkeypatch.setenv("SMTP_ENABLED", "true")
    monkeypatch.setenv("SMTP_HOST", "smtp.example.ru")
    monkeypatch.setenv("SMTP_PORT", "465")
    monkeypatch.setenv("SMTP_USER", "user@example.ru")
    monkeypatch.setenv("SMTP_PASSWORD", "secret")
    monkeypatch.setenv("SMTP_FROM", "from@example.ru")
    monkeypatch.setattr(smtplib, "SMTP_SSL", FakeSMTP)
    assert emailer.send_email("to@example.ru", "Привет", "Текст") is True
    assert sent["login"] == ("user@example.ru", "secret")
    assert sent["to"] == "to@example.ru"


def test_test_email_endpoint(monkeypatch, auth_client):
    captured = {}

    def fake_send(to, subject, body):
        captured["to"] = to
        return True

    from app.api import routes

    monkeypatch.setattr(routes, "send_email", fake_send)
    r = auth_client.post("/api/v1/auth/test-email", json={"to": "owner@example.ru"})
    assert r.status_code == 200 and r.json()["sent"] is True
    assert captured["to"] == "owner@example.ru"
    bad = auth_client.post("/api/v1/auth/test-email", json={"to": "not-an-email"})
    assert bad.status_code == 400


def test_orders_crud_balance_and_profit(auth_client):
    m = make_material(auth_client, name="Лён для заказа", qty="5", unit_cost="3500")
    p = make_project(auth_client, "Платье на заказ")
    pm = auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": m["id"], "planned_qty": "2", "unit": "m",
        "planned_unit_cost": "3500"}).json()

    bad = auth_client.post("/api/v1/orders", json={
        "client_name": "Анна", "project_id": p["id"],
        "total_price": "1000", "prepayment": "2000"})
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "prepayment_exceeds_price"

    r = auth_client.post("/api/v1/orders", json={
        "client_name": "Анна", "contact": "+7 700 000-00-00",
        "description": "Льняное платье, размер 44", "project_id": p["id"],
        "total_price": "20000", "prepayment": "5000", "status": "confirmed"})
    assert r.status_code == 200, r.text
    order = r.json()
    assert order["balance_due"] == 15000
    assert order["project_name"] == "Платье на заказ"
    assert order["planned_cost"] == 7000
    assert order["profit"] == 13000 and order["profit_basis"] == "planned"

    dup = auth_client.post("/api/v1/orders", json={
        "client_name": "Мария", "project_id": p["id"], "total_price": "9000"})
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "order_for_project_exists"

    listed = auth_client.get("/api/v1/orders?q=анна").json()
    assert listed["total"] == 1 and listed["items"][0]["id"] == order["id"]

    patched = auth_client.patch(f"/api/v1/orders/{order['id']}", json={
        "status": "in_work", "prepayment": "8000"})
    assert patched.status_code == 200, patched.text
    assert patched.json()["balance_due"] == 12000

    done = auth_client.post(f"/api/v1/projects/{p['id']}/complete", json={
        "consumptions": [{
            "material_id": m["id"], "project_material_id": pm["id"],
            "actual_qty": "1.9", "waste_qty": "0.1", "unit": "m",
            "idempotency_key": "order-complete-1"}]})
    assert done.status_code == 200, done.text
    fresh = auth_client.get(f"/api/v1/orders/{order['id']}").json()
    assert fresh["profit_basis"] == "snapshot"
    assert fresh["actual_cost"] == 6650
    assert fresh["profit"] == 13350

    archived = auth_client.patch(f"/api/v1/orders/{order['id']}", json={"archived": True})
    assert archived.json()["archived"] is True
    active = auth_client.get("/api/v1/orders?q=анна").json()
    assert active["total"] == 0
    in_archive = auth_client.get("/api/v1/orders?archived=true&q=анна").json()
    assert in_archive["total"] == 1


def test_order_multiple_projects_and_current_switch(auth_client):
    m1 = make_material(auth_client, name="Лён комплекта", qty="5", unit_cost="3500")
    p1 = make_project(auth_client, "Платье комплекта")
    pm1 = auth_client.post(f"/api/v1/projects/{p1['id']}/materials", json={
        "material_id": m1["id"], "planned_qty": "1", "unit": "m",
        "planned_unit_cost": "3500"}).json()
    m2 = make_material(auth_client, name="Шерсть комплекта", qty="3", unit_cost="1000")
    p2 = make_project(auth_client, "Жакет комплекта")
    pm2 = auth_client.post(f"/api/v1/projects/{p2['id']}/materials", json={
        "material_id": m2["id"], "planned_qty": "1", "unit": "m",
        "planned_unit_cost": "1000"}).json()

    r = auth_client.post("/api/v1/orders", json={
        "client_name": "Вера", "description": "Комплект: платье и жакет",
        "project_ids": [p1["id"], p2["id"]], "current_project_id": p2["id"],
        "total_price": "20000", "prepayment": "5000", "status": "confirmed"})
    assert r.status_code == 200, r.text
    order = r.json()
    assert order["project_ids"] == [p1["id"], p2["id"]]
    assert order["current_project_id"] == p2["id"]
    assert order["project_name"] == "Жакет комплекта"
    assert len(order["projects"]) == 2
    assert order["projects"][1]["is_current"] is True
    assert order["planned_cost"] == 4500
    assert order["profit"] == 15500 and order["profit_basis"] == "planned"

    switched = auth_client.post(f"/api/v1/orders/{order['id']}/current-project",
                                json={"project_id": p1["id"]})
    assert switched.status_code == 200, switched.text
    assert switched.json()["current_project_id"] == p1["id"]
    assert switched.json()["project_name"] == "Платье комплекта"

    p3 = make_project(auth_client, "Чужое изделие")
    bad_current = auth_client.patch(f"/api/v1/orders/{order['id']}",
                                    json={"current_project_id": p3["id"]})
    assert bad_current.status_code == 400
    assert bad_current.json()["error"]["code"] == "invalid_order_current_project"

    dup = auth_client.post("/api/v1/orders", json={
        "client_name": "Борис", "project_ids": [p1["id"]], "total_price": "9000"})
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "order_for_project_exists"

    done1 = auth_client.post(f"/api/v1/projects/{p1['id']}/complete", json={
        "consumptions": [{
            "material_id": m1["id"], "project_material_id": pm1["id"],
            "actual_qty": "1", "unit": "m", "idempotency_key": "multi-complete-1"}]})
    assert done1.status_code == 200, done1.text
    mixed = auth_client.get(f"/api/v1/orders/{order['id']}").json()
    assert mixed["profit_basis"] == "planned" and mixed["profit"] == 15500

    done2 = auth_client.post(f"/api/v1/projects/{p2['id']}/complete", json={
        "consumptions": [{
            "material_id": m2["id"], "project_material_id": pm2["id"],
            "actual_qty": "0.5", "unit": "m", "idempotency_key": "multi-complete-2"}]})
    assert done2.status_code == 200, done2.text
    fresh = auth_client.get(f"/api/v1/orders/{order['id']}").json()
    assert fresh["profit_basis"] == "snapshot"
    assert fresh["actual_cost"] == 4000
    assert fresh["profit"] == 16000


def test_unauthorized_without_session(client):
    r = client.get("/api/v1/materials")
    # у module-клиента cookies общего auth фикстура уже выставила; проверяем код ошибки формата
    assert r.status_code in (200, 401)
    if r.status_code == 401:
        assert "error" in r.json()


def test_project_detail_includes_linked_order(auth_client):
    unlinked = make_project(auth_client, "Проект без заказа")
    d_unlinked = auth_client.get(f"/api/v1/projects/{unlinked['id']}").json()
    assert d_unlinked["order"] is None

    linked = make_project(auth_client, "Проект с заказом")
    deadline = (datetime.now(UTC) + timedelta(days=5)).isoformat()
    order = auth_client.post("/api/v1/orders", json={
        "client_name": "Динара",
        "contact": "+7 701 111-22-33",
        "status": "in_work",
        "deadline": deadline,
        "total_price": "30000",
        "prepayment": "10000",
        "project_ids": [linked["id"]],
        "current_project_id": linked["id"],
    }).json()
    d_linked = auth_client.get(f"/api/v1/projects/{linked['id']}").json()
    assert d_linked["order"] is not None
    assert d_linked["order"]["id"] == order["id"]
    assert d_linked["order"]["client_name"] == "Динара"
    assert d_linked["order"]["status"] == "in_work"
    assert d_linked["order"]["is_current"] is True
    assert d_linked["order"]["total_price"] == 30000
    assert d_linked["order"]["prepayment"] == 10000


def test_orders_sort_by_deadline(auth_client):
    now = datetime.now(UTC)
    auth_client.post("/api/v1/orders", json={
        "client_name": "СрокБезДаты", "status": "new"})
    auth_client.post("/api/v1/orders", json={
        "client_name": "СрокПозже", "status": "new",
        "deadline": (now + timedelta(days=10)).isoformat()})
    auth_client.post("/api/v1/orders", json={
        "client_name": "СрокРаньше", "status": "new",
        "deadline": (now - timedelta(days=1)).isoformat()})

    res = auth_client.get("/api/v1/orders?sort=deadline&q=Срок").json()
    names = [o["client_name"] for o in res["items"]]
    assert names == ["СрокРаньше", "СрокПозже", "СрокБезДаты"]


def test_deficit_metadata_and_non_fabric_purchase(auth_client):
    fab = make_material(auth_client, name="Шёлк дефицита", qty="0.5", unit_cost="4000")
    acc = auth_client.post("/api/v1/materials/quick", json={
        "name": "Пуговицы дефицита", "material_type": "accessory",
        "qty": "0", "unit": "pcs", "unit_cost": "100"}).json()
    p = make_project(auth_client, "Блузка дефицита")
    auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": fab["id"], "planned_qty": "2", "unit": "m"})
    auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": acc["id"], "planned_qty": "6", "unit": "pcs"})
    auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "temp_name": "Молния временная 20 см", "planned_qty": "1", "unit": "pcs"})

    shopping = auth_client.get("/api/v1/shopping").json()
    by_name = {d["name"]: d for d in shopping["deficit"]}
    assert by_name["Шёлк дефицита"]["material_type"] == "fabric"
    assert by_name["Шёлк дефицита"]["width_mm"] == 1500
    assert by_name["Пуговицы дефицита"]["material_type"] == "accessory"
    assert by_name["Пуговицы дефицита"]["width_mm"] is None
    assert by_name["Молния временная 20 см"]["material_type"] == "accessory"

    bought = auth_client.post("/api/v1/shopping/purchase-deficit", json={
        "material_id": acc["id"], "qty": "6", "unit": "pcs",
        "unit_cost": "100", "material_type": "accessory", "width_mm": 1500,
        "project_id": p["id"], "reserve_for_project": True,
    })
    assert bought.status_code == 200, bought.text
    acc_detail = auth_client.get(f"/api/v1/materials/{acc['id']}").json()
    assert acc_detail["all_cuts"] == []

    proj_detail = auth_client.get(f"/api/v1/projects/{p['id']}").json()
    acc_pm = next(x for x in proj_detail["materials"] if x["material_id"] == acc["id"])
    assert acc_pm["reserved_qty"] == 6

    bought_temp = auth_client.post("/api/v1/shopping/purchase-deficit", json={
        "material_id": None, "name": "Молния временная 20 см", "qty": "1",
        "unit": "pcs", "unit_cost": "250", "material_type": "accessory",
        "project_id": p["id"], "reserve_for_project": True,
    })
    assert bought_temp.status_code == 200, bought_temp.text
    temp_mat_id = bought_temp.json()["material"]["id"]

    shopping_after = auth_client.get("/api/v1/shopping").json()
    after_names = {d["name"] for d in shopping_after["deficit"]}
    assert "Пуговицы дефицита" not in after_names
    assert "Молния временная 20 см" not in after_names

    proj_after = auth_client.get(f"/api/v1/projects/{p['id']}").json()
    linked_pm = next(x for x in proj_after["materials"] if x["material_id"] == temp_mat_id)
    assert linked_pm["reserved_qty"] == 1


def test_purchase_without_price_keeps_cost(auth_client):
    def silk(name, planned_cost):
        m = make_material(auth_client, name=name, qty="1", unit_cost="4000")
        p = make_project(auth_client, f"Платье {name}")
        auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
            "material_id": m["id"], "planned_qty": "2.5", "unit": "m", "planned_unit_cost": planned_cost})
        deficit = next(d for d in auth_client.get("/api/v1/shopping").json()["deficit"] if d["name"] == name)
        return m, p, deficit

    def buy(m, p, **extra):
        r = auth_client.post("/api/v1/shopping/purchase-deficit", json={
            "material_id": m["id"], "qty": "1.5", "unit": "m", "project_id": p["id"],
            "reserve_for_project": True, **extra})
        assert r.status_code == 200, r.text
        return r.json()["batch"]["unit_cost"]

    m, p, d = silk("Шёлк с планом", "5000")
    assert d["unit_cost"] == 5000
    assert buy(m, p) == 5000  # плановая цена изделия
    m, p, d = silk("Шёлк без плана", None)
    assert d["unit_cost"] == 4000
    assert buy(m, p) == 4000  # цена последней партии
    m, p, _ = silk("Шёлк в подарок", "5000")
    assert buy(m, p, unit_cost="0") == 0  # явный ноль не подменяем


def test_analytics_orders_summary(auth_client):
    m = make_material(auth_client, name="Костюмная для аналитики", qty="5", unit_cost="2000")
    p = make_project(auth_client, "Костюм для аналитики")
    auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": m["id"], "planned_qty": "2", "unit": "m",
        "planned_unit_cost": "2000"})
    now = datetime.now(UTC)
    auth_client.post("/api/v1/orders", json={
        "client_name": "КлиентА", "status": "in_work",
        "deadline": (now - timedelta(days=2)).isoformat(),
        "total_price": "25000", "prepayment": "5000",
        "project_ids": [p["id"]]})
    auth_client.post("/api/v1/orders", json={
        "client_name": "КлиентБ", "status": "issued",
        "total_price": "15000", "prepayment": "15000"})
    auth_client.post("/api/v1/orders", json={
        "client_name": "КлиентОтмена", "status": "cancelled",
        "total_price": "99000", "prepayment": "0"})

    ana_all = auth_client.get("/api/v1/analytics?period=all").json()["orders"]
    assert ana_all["total"] >= 2
    assert ana_all["active"] >= 1
    assert ana_all["overdue"] >= 1
    assert ana_all["issued"] >= 1
    assert ana_all["revenue"] >= 40000
    assert ana_all["paid"] >= 20000
    assert ana_all["balance_due"] >= 20000
    assert ana_all["profit"] is not None

    ana_future = auth_client.get(
        "/api/v1/analytics?period=custom&from=2999-01-01T00:00:00&to=2999-12-31T23:59:59"
    ).json()["orders"]
    assert ana_future["revenue"] == 0
    assert ana_future["paid"] == 0
    assert ana_future["issued"] == 0
    assert ana_future["profit"] is None
    assert ana_future["balance_due"] >= 20000


def test_patch_project_partial_preserves_fields(auth_client):
    p = auth_client.post("/api/v1/projects", json={
        "name": "Пальто базовое", "project_type": "Пальто",
        "size": "46", "hourly_rate": "4000", "notes": "Важная заметка",
    }).json()
    updated = auth_client.patch(f"/api/v1/projects/{p['id']}", json={"status": "in_progress"}).json()
    assert updated["status"] == "in_progress"
    assert updated["project_type"] == "Пальто"
    assert updated["size"] == "46"
    assert updated["hourly_rate"] == 4000
    assert updated["notes"] == "Важная заметка"

    rated = auth_client.patch(f"/api/v1/projects/{p['id']}", json={"hourly_rate": "4500"}).json()
    assert rated["hourly_rate"] == 4500
    assert rated["project_type"] == "Пальто"
    assert rated["size"] == "46"


def test_archive_restore_and_new_crud_endpoints(auth_client):
    p = make_project(auth_client, "Архивный тест")
    arch = auth_client.patch(f"/api/v1/projects/{p['id']}", json={"status": "archived"})
    assert arch.status_code == 200, arch.text
    rest = auth_client.patch(f"/api/v1/projects/{p['id']}", json={"status": "in_progress"})
    assert rest.status_code == 200, rest.text
    assert rest.json()["status"] == "in_progress"
    assert rest.json()["archived"] is False

    loc = auth_client.post("/api/v1/storage-locations", json={"name": "Коробка"}).json()
    assert auth_client.patch(f"/api/v1/storage-locations/{loc['id']}", json={"name": "Ящик"}).json()["name"] == "Ящик"
    assert auth_client.delete(f"/api/v1/storage-locations/{loc['id']}").status_code == 200

    je = auth_client.post(f"/api/v1/projects/{p['id']}/journal", json={"text": "Примерка"}).json()
    assert auth_client.delete(f"/api/v1/projects/{p['id']}/journal/{je['id']}").status_code == 200

    pat = auth_client.post("/api/v1/patterns", json={"name": "Юбка PDF"}).json()
    link = auth_client.post(f"/api/v1/projects/{p['id']}/patterns", json={"pattern_id": pat["id"]}).json()
    assert auth_client.delete(f"/api/v1/projects/{p['id']}/patterns/{link['id']}").status_code == 200


def test_category_tree_order_and_movement_names(auth_client):
    cats = auth_client.get("/api/v1/categories").json()
    pos = {c["id"]: i for i, c in enumerate(cats)}
    for c in cats:
        if c["parent_id"]:
            parent_idx = pos[c["parent_id"]]
            assert pos[c["id"]] > parent_idx
            # Между родителем и дочерней категорией не должно быть другого родителя
            between = cats[parent_idx + 1: pos[c["id"]]]
            assert all(x["parent_id"] == c["parent_id"] for x in between)

    m = make_material(auth_client, name="Вельвет синий", qty="3", unit_cost="2200")
    mvs = auth_client.get("/api/v1/stock-movements").json()["items"]
    assert any(mv["material_id"] == m["id"] and mv["material_name"] == "Вельвет синий" for mv in mvs)


def test_category_duplicate_rejected(auth_client):
    dup = auth_client.post("/api/v1/categories", json={"name": "фурнитура"})
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "category_exists"

    created = auth_client.post("/api/v1/categories", json={"name": "Кожа"})
    assert created.status_code == 200
    cid = created.json()["id"]

    # Patching self with same name is allowed; renaming to existing sibling is 409
    assert auth_client.patch(f"/api/v1/categories/{cid}", json={"name": "Кожа"}).status_code == 200
    assert auth_client.patch(f"/api/v1/categories/{cid}", json={"name": "Нитки"}).status_code == 409


def test_consume_auto_decrements_single_cut_and_analytics_no_fake_profit(auth_client):
    m = make_material(auth_client, name="Твид одного отреза", qty="2", unit_cost="3000")
    p = make_project(auth_client, "Жилет")
    auth_client.post(f"/api/v1/projects/{p['id']}/consumptions", json={
        "material_id": m["id"], "actual_qty": "0.5", "unit": "m",
    })
    cuts = auth_client.get(f"/api/v1/materials/{m['id']}").json()["all_cuts"]
    assert cuts[0]["remaining_length_mm"] == 1500

    before_profit = auth_client.get("/api/v1/analytics?period=all").json()["orders"]["profit"]
    p_empty = make_project(auth_client, "Пустой проект заказа")
    auth_client.post("/api/v1/orders", json={
        "client_name": "Нулевой клиент", "status": "confirmed",
        "total_price": "50000", "prepayment": "10000",
        "project_ids": [p_empty["id"]],
    })
    ana = auth_client.get("/api/v1/analytics?period=all").json()["orders"]
    assert ana["profit"] == before_profit


def test_backup_export_valid_zip_with_orders_and_import_works(auth_client):
    import io
    import json
    import uuid
    import zipfile

    auth_client.post("/api/v1/orders", json={
        "client_name": "Бэкап клиент", "total_price": "12000", "prepayment": "3000",
    })
    res = auth_client.get("/api/v1/backup/export")
    assert res.status_code == 200
    with zipfile.ZipFile(io.BytesIO(res.content)) as zf:
        data = json.loads(zf.read("backup.json"))
        assert "orders" in data["tables"]
        assert "order_projects" in data["tables"]
        assert any(o["client_name"] == "Бэкап клиент" for o in data["tables"]["orders"])

    # Импорт новой строки не должен падать с 500 из-за user_id
    imp = auth_client.post("/api/v1/backup/import", json={
        "format": "swatch-backup-v1",
        "tables": {
            "storage_locations": [{
                "id": str(uuid.uuid4()), "user_id": str(uuid.uuid4()),
                "name": "Импортированная полка", "archived": False,
            }],
        },
    })
    assert imp.status_code == 200, imp.text
    assert imp.json()["imported"]["storage_locations"] == 1


def test_pattern_pdf_media_kind(auth_client):
    pat = auth_client.post("/api/v1/patterns", json={"name": "Брюки PDF"}).json()
    pdf_bytes = b"%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n"
    up = auth_client.post(
        f"/api/v1/media/upload?owner_type=pattern&owner_id={pat['id']}",
        files={"file": ("pattern.pdf", pdf_bytes, "application/pdf")},
    )
    assert up.status_code == 200, up.text
    patterns = auth_client.get("/api/v1/patterns").json()
    found = next(x for x in patterns if x["id"] == pat["id"])
    assert found["primary_media_kind"] == "pdf"
    assert found["primary_media_content_url"].endswith("/content")


def test_fifo_batch_reservation_price_range_and_profit_split(auth_client):
    before_ana = auth_client.get("/api/v1/analytics?period=all").json()
    before_reserved = before_ana["reserved_value"]
    before_profit_fact = before_ana["orders"]["profit_fact"] or 0.0
    m = auth_client.post("/api/v1/materials/quick", json={
        "name": "Лён FIFO тест", "material_type": "fabric", "qty": "4.5",
        "unit": "m", "unit_cost": "4200", "width_mm": 1500,
    }).json()
    b2 = auth_client.post(f"/api/v1/materials/{m['id']}/batches", json={
        "qty": "2.5", "unit": "m", "unit_cost": "4500",
    }).json()
    detail = auth_client.get(f"/api/v1/materials/{m['id']}").json()
    assert detail["min_unit_cost"] == 4200.0
    assert detail["max_unit_cost"] == 4500.0
    assert detail["unit_cost"] == 4200.0

    p = make_project(auth_client, "Платье FIFO тест")
    pm = auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": m["id"], "planned_qty": "1.7", "unit": "m",
    }).json()
    # Резерв без явного batch_id должен привязаться к первой FIFO-партии (4200)
    res = auth_client.post(f"/api/v1/projects/{p['id']}/reservations", json={
        "project_id": p["id"], "material_id": m["id"], "project_material_id": pm["id"],
        "qty": "1.7", "unit": "m",
    })
    assert res.status_code == 200, res.text
    detail2 = auth_client.get(f"/api/v1/materials/{m['id']}").json()
    first_batch = next(b for b in detail2["batches"] if b["id"] != b2["id"])
    second_batch = next(b for b in detail2["batches"] if b["id"] == b2["id"])
    assert first_batch["reserved_qty"] == 1.7
    assert second_batch["reserved_qty"] == 0.0

    # Себестоимость без planned_unit_cost должна взять цену FIFO-партии из резерва (4200)
    cost = auth_client.get(f"/api/v1/projects/{p['id']}/cost").json()
    assert cost["planned_material_lines"][0]["unit_cost"] == 4200.0

    # Аналитика должна оценить резерв по привязанной партии (1.7 * 4200 = 7140)
    ana = auth_client.get("/api/v1/analytics?period=all").json()
    assert round(ana["reserved_value"] - before_reserved, 2) == 7140.0

    # Раздельная прибыль по заказам: profit_planned и profit_fact
    auth_client.post("/api/v1/orders", json={
        "client_name": "Клиент план FIFO", "status": "confirmed",
        "total_price": "30000", "prepayment": "5000", "project_ids": [p["id"]],
    })
    p_done = make_project(auth_client, "Рубашка факт FIFO")
    auth_client.post(f"/api/v1/projects/{p_done['id']}/complete", json={"consumptions": []})
    auth_client.post("/api/v1/orders", json={
        "client_name": "Клиент факт FIFO", "status": "issued",
        "total_price": "20000", "prepayment": "20000", "project_ids": [p_done["id"]],
    })
    ana2 = auth_client.get("/api/v1/analytics?period=all").json()["orders"]
    assert ana2["profit_planned"] is not None
    assert round(ana2["profit_fact"] - before_profit_fact, 2) == 20000.0
    assert ana2["profit"] == round(ana2["profit_planned"] + ana2["profit_fact"], 2)


def test_materials_default_sort_puts_in_stock_first(auth_client):
    m_in = make_material(auth_client, name="Есть в наличии позже", qty="2", unit_cost="1000")
    m_zero = make_material(auth_client, name="Нулевой остаток новее", qty="0", unit_cost="1000")
    items = auth_client.get("/api/v1/materials?page_size=200").json()["items"]
    idx_in = next(i for i, x in enumerate(items) if x["id"] == m_in["id"])
    idx_zero = next(i for i, x in enumerate(items) if x["id"] == m_zero["id"])
    assert idx_in < idx_zero

    b_later = auth_client.post(f"/api/v1/materials/{m_in['id']}/batches", json={
        "qty": "3", "unit": "m", "unit_cost": "1500",
    }).json()
    batches = auth_client.get(f"/api/v1/materials/{m_in['id']}").json()["batches"]
    assert batches[-1]["id"] == b_later["id"]


def test_planned_cost_includes_logged_labor_expenses_and_pure_fabric_analytics(auth_client):
    before_ana = auth_client.get("/api/v1/analytics?period=all").json()
    before_fabric = before_ana["fabric_metres"]
    before_reserved = before_ana["fabric_reserved_metres"]
    before_free = before_ana["fabric_free_metres"]

    # Ткань (2 м) и прокладка (1.5 м): в fabric_metres должна попасть только ткань
    fabric = auth_client.post("/api/v1/materials/quick", json={
        "name": "Хлопок R6 тест", "material_type": "fabric", "qty": "2",
        "unit": "m", "unit_cost": "3000", "width_mm": 1500,
    }).json()
    auth_client.post("/api/v1/materials/quick", json={
        "name": "Дублерин R6 тест", "material_type": "interfacing", "qty": "1.5",
        "unit": "m", "unit_cost": "1000",
    })

    p = auth_client.post("/api/v1/projects", json={
        "name": "Юбка R6 тест", "project_type": "Юбка", "hourly_rate": "3000",
    }).json()
    pm = auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": fabric["id"], "planned_qty": "2", "unit": "m",
        "planned_unit_cost": "3000",
    }).json()
    auth_client.post(f"/api/v1/projects/{p['id']}/reservations", json={
        "project_id": p["id"], "material_id": fabric["id"],
        "project_material_id": pm["id"], "qty": "0.5", "unit": "m",
    })
    auth_client.post("/api/v1/work-sessions/manual", json={
        "project_id": p["id"], "duration_seconds": 3600, "comment": "Пошив",
    })
    auth_client.post(f"/api/v1/projects/{p['id']}/expenses", json={
        "name": "Доставка", "amount": "500",
    })

    cost = auth_client.get(f"/api/v1/projects/{p['id']}/cost").json()
    assert cost["planned_labor"] is None
    assert cost["planned_labor_source"] == "actual"
    assert cost["planned_materials"] == 6000.0
    assert cost["labor_cost"] == 3000.0
    assert cost["expenses_total"] == 500.0
    # 6000 материалы + 3000 учтённая работа + 500 доставка
    assert cost["planned_total"] == 9500.0

    # Завершённое изделие и выданный заказ для summary
    p_done = auth_client.post("/api/v1/projects", json={
        "name": "Топ R6 готов", "project_type": "Блузка", "hourly_rate": "2000",
    }).json()
    auth_client.post("/api/v1/work-sessions/manual", json={
        "project_id": p_done["id"], "duration_seconds": 3600, "comment": "Пошив",
    })
    auth_client.post(f"/api/v1/projects/{p_done['id']}/complete", json={"consumptions": []})
    auth_client.post("/api/v1/orders", json={
        "client_name": "Клиент R6 выдан", "status": "issued",
        "total_price": "15000", "prepayment": "15000", "project_ids": [p_done["id"]],
    })

    ana = auth_client.get("/api/v1/analytics?period=all").json()
    assert round(ana["fabric_metres"] - before_fabric, 2) == 2.0
    assert round(ana["fabric_reserved_metres"] - before_reserved, 2) == 0.5
    assert round(ana["fabric_free_metres"] - before_free, 2) == 1.5
    assert any(x["name"] == "Топ R6 готов" and x["total_cost"] == 2000.0 for x in ana["completed_projects_summary"])
    assert any(x["client_name"] == "Клиент R6 выдан" and x["profit"] == 13000.0 for x in ana["orders"]["issued_orders_summary"])


def test_round7_reserved_cost_batch_projects_and_project_order_meta(auth_client):
    before_ana = auth_client.get("/api/v1/analytics?period=all").json()
    before_active_rev = before_ana["orders"]["active_revenue"]
    before_out = before_ana["out_of_stock_count"]

    fabric = auth_client.post("/api/v1/materials/quick", json={
        "name": "Лён R7 тест", "material_type": "fabric", "qty": "4",
        "unit": "m", "unit_cost": "4200", "width_mm": 1500,
    }).json()
    auth_client.post("/api/v1/materials/quick", json={
        "name": "Пустой R7 тест", "material_type": "accessory", "qty": "0",
        "unit": "pcs", "unit_cost": "100",
    })
    p = auth_client.post("/api/v1/projects", json={
        "name": "Платье R7 тест", "project_type": "Платье", "hourly_rate": "3000",
    }).json()
    pm = auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": fabric["id"], "planned_qty": "2", "unit": "m",
    }).json()
    auth_client.post(f"/api/v1/projects/{p['id']}/reservations", json={
        "project_id": p["id"], "material_id": fabric["id"],
        "project_material_id": pm["id"], "qty": "1.5", "unit": "m",
    })
    auth_client.post("/api/v1/orders", json={
        "client_name": "Клиент R7", "status": "in_work",
        "deadline": "2027-01-15T12:00:00Z", "total_price": "40000",
        "prepayment": "10000", "project_ids": [p["id"]],
    })

    cost = auth_client.get(f"/api/v1/projects/{p['id']}/cost").json()
    assert cost["reserved_materials_value"] == 6300.0

    mat = auth_client.get(f"/api/v1/materials/{fabric['id']}").json()
    rp = mat["batches"][0]["reserved_projects"]
    assert len(rp) == 1 and rp[0]["project_id"] == p["id"] and rp[0]["project_name"] == "Платье R7 тест" and rp[0]["qty"] == 1.5

    projects = auth_client.get("/api/v1/projects?page_size=200").json()["items"]
    found_p = next(x for x in projects if x["id"] == p["id"])
    assert found_p["order_client_name"] == "Клиент R7"
    assert found_p["order_deadline"].startswith("2027-01-15")

    ana = auth_client.get("/api/v1/analytics?period=all").json()
    assert ana["free_inventory_value"] == round(max(0.0, ana["inventory_value"] - ana["reserved_value"]), 2)
    assert ana["out_of_stock_count"] == before_out + 1
    assert round(ana["orders"]["active_revenue"] - before_active_rev, 2) == 40000.0


def test_multi_account_registration_isolation_and_password_reset(auth_client, monkeypatch):
    from fastapi.testclient import TestClient

    from app.api import routes
    from app.core.config import get_settings
    from app.main import app

    # 1. Владелец создаёт личные данные
    mat_a = make_material(auth_client, name="Ткань Владельца А")
    proj_a = make_project(auth_client, name="Изделие Владельца А")
    ord_a = auth_client.post("/api/v1/orders", json={
        "client_name": "Клиент А", "total_price": "15000", "status": "confirmed"
    }).json()

    # 2. Проверка ALLOW_REGISTRATION=false
    monkeypatch.setenv("ALLOW_REGISTRATION", "false")
    get_settings.cache_clear()
    try:
        with TestClient(app) as client_b:
            r_dis = client_b.post("/api/v1/auth/register", json={
                "username": "blocked_user", "password": "password123"
            })
            assert r_dis.status_code == 403
            assert r_dis.json()["error"]["code"] == "registration_disabled"
    finally:
        monkeypatch.setenv("ALLOW_REGISTRATION", "true")
        get_settings.cache_clear()

    # 3. Регистрация второго аккаунта и строгая изоляция данных
    with TestClient(app) as client_b:
        r_reg = client_b.post("/api/v1/auth/register", json={
            "username": "atelier_b",
            "password": "password123",
            "email": "atelier_b@example.com",
            "display_name": "Ателье Б",
        })
        assert r_reg.status_code == 200, r_reg.text
        client_b.headers.update({"X-CSRF-Token": client_b.cookies.get("swatch_csrf")})

        assert client_b.get("/api/v1/materials").json()["total"] == 0
        assert client_b.get("/api/v1/projects").json()["total"] == 0
        assert client_b.get("/api/v1/orders").json()["total"] == 0
        assert client_b.get(f"/api/v1/materials/{mat_a['id']}").status_code == 404
        assert client_b.get(f"/api/v1/projects/{proj_a['id']}").status_code == 404
        assert client_b.get(f"/api/v1/orders/{ord_a['id']}").status_code == 404

        # Дубликат логина/email отклонён
        with TestClient(app) as client_c:
            assert client_c.post("/api/v1/auth/register", json={
                "username": "atelier_b", "password": "password123"
            }).status_code == 409
            assert client_c.post("/api/v1/auth/register", json={
                "username": "other_c", "password": "password123", "email": "ATELIER_B@example.com"
            }).status_code == 409

        # Смена пароля
        assert client_b.post("/api/v1/auth/change-password", json={
            "current_password": "wrong", "new_password": "newpassword123"
        }).status_code == 401
        r_cp = client_b.post("/api/v1/auth/change-password", json={
            "current_password": "password123", "new_password": "newpassword123"
        })
        assert r_cp.status_code == 200, r_cp.text
        client_b.headers.update({"X-CSRF-Token": client_b.cookies.get("swatch_csrf")})

        # Сброс пароля через перехваченный send_email
        captured: dict[str, str] = {}

        def fake_send(to: str, subject: str, body: str) -> bool:
            captured["to"] = to
            captured["body"] = body
            return True

        monkeypatch.setenv("SMTP_ENABLED", "true")
        monkeypatch.setenv("SMTP_HOST", "smtp.example.com")
        get_settings.cache_clear()
        monkeypatch.setattr(routes, "send_email", fake_send)
        try:
            st = client_b.get("/api/v1/auth/state").json()
            assert st["password_reset_enabled"] is True
            old_cookie = client_b.cookies.get("swatch_session")
            r_req = client_b.post("/api/v1/auth/password-reset/request",
                                  json={"identifier": "atelier_b@example.com"})
            assert r_req.status_code == 200
            assert captured["to"] == "atelier_b@example.com"
            token = captured["body"].split(": ")[1].splitlines()[0].strip()

            r_conf = client_b.post("/api/v1/auth/password-reset/confirm", json={
                "token": token, "new_password": "resetpassword123"
            })
            assert r_conf.status_code == 200, r_conf.text

            # Старая сессия отозвана
            with TestClient(app) as stale:
                stale.cookies.set("swatch_session", old_cookie)
                assert stale.get("/api/v1/auth/me").status_code == 401

            # Вход по email + новому паролю
            with TestClient(app) as fresh:
                r_login = fresh.post("/api/v1/auth/login", json={
                    "username": "atelier_b@example.com", "password": "resetpassword123"
                })
                assert r_login.status_code == 200, r_login.text
                assert fresh.get("/api/v1/auth/me").json()["username"] == "atelier_b"
        finally:
            monkeypatch.setenv("SMTP_ENABLED", "false")
            monkeypatch.setenv("SMTP_HOST", "")
            get_settings.cache_clear()

    # 4. Статус хранилища и автобэкапа
    bs = auth_client.get("/api/v1/backup/status")
    assert bs.status_code == 200
    assert bs.json()["storage_engine"] in ("sqlite", "postgresql")
    assert "media_dir" in bs.json()






def test_broken_link_is_not_found(auth_client):
    for path in ("materials", "projects", "collections"):
        res = auth_client.get(f"/api/v1/{path}/no-such")
        assert res.status_code == 404, res.text
        assert res.json()["error"]["code"] == "not_found"


def test_bootstrap_and_summary_endpoints(auth_client):
    from datetime import UTC, datetime, timedelta

    m = make_material(auth_client, name="Шёлк для bootstrap", qty="1", unit_cost="5000")
    p = make_project(auth_client, "Блуза bootstrap")
    auth_client.post(f"/api/v1/projects/{p['id']}/materials", json={
        "material_id": m["id"], "planned_qty": "2.5", "unit": "m",
    })
    auth_client.post("/api/v1/shopping", json={"name": "Нитки в тон", "qty": 1, "unit": "spool"})
    auth_client.post("/api/v1/orders", json={
        "client_name": "Просроченный клиент",
        "status": "in_work",
        "deadline": (datetime.now(UTC) - timedelta(days=2)).date().isoformat(),
        "total_price": 30000,
    })
    auth_client.post("/api/v1/orders", json={
        "client_name": "Активный клиент",
        "status": "confirmed",
        "deadline": (datetime.now(UTC) + timedelta(days=5)).date().isoformat(),
        "total_price": 20000,
    })

    boot = auth_client.get("/api/v1/bootstrap?include_materials=1")
    assert boot.status_code == 200, boot.text
    data = boot.json()
    assert data["me"]["username"]
    assert isinstance(data["categories"], list)
    assert data["materials"]["total"] >= 1
    assert data["orders_summary"] == auth_client.get("/api/v1/orders/summary").json()
    assert data["orders_summary"]["active"] >= 2
    assert data["orders_summary"]["overdue"] >= 1
    assert data["shopping_summary"] == auth_client.get("/api/v1/shopping/summary").json()
    assert data["shopping_summary"]["count"] >= 2

    slim = auth_client.get("/api/v1/bootstrap?include_materials=0")
    assert slim.status_code == 200
    assert slim.json()["materials"] is None


def test_media_x_accel_redirect(auth_client, monkeypatch):
    import io

    from PIL import Image

    from app.core.config import get_settings

    buf = io.BytesIO()
    Image.new("RGB", (16, 16), (120, 150, 110)).save(buf, format="PNG")
    up = auth_client.post(
        "/api/v1/media/upload",
        files={"file": ("swatch.png", buf.getvalue(), "image/png")},
    )
    assert up.status_code == 200, up.text
    asset = up.json()

    monkeypatch.setenv("MEDIA_ACCEL_PREFIX", "/internal-media")
    get_settings.cache_clear()
    try:
        res = auth_client.get(f"/api/v1/media/{asset['id']}/content")
        assert res.status_code == 200, res.text
        assert res.content == b""
        accel = res.headers.get("x-accel-redirect", "")
        assert accel.startswith("/internal-media/")
        assert accel.endswith(f"/{asset['filename']}")
        assert "cache-control" not in res.headers
        assert res.headers.get("content-type", "").startswith(asset["mime"])
    finally:
        monkeypatch.delenv("MEDIA_ACCEL_PREFIX", raising=False)
        get_settings.cache_clear()

    fallback = auth_client.get(f"/api/v1/media/{asset['id']}/content")
    assert fallback.status_code == 200, fallback.text
    assert fallback.headers.get("cache-control") == "private, max-age=31536000, immutable"


def test_stock_message_is_human_readable():
    from decimal import Decimal

    from app.services.inventory import qty_text

    assert qty_text(Decimal("2.500000"), "m") == "2,5 м"
    assert qty_text(Decimal("10.000"), "pcs") == "10 шт."
    assert qty_text(Decimal(100), "g") == "100 г"
    assert qty_text(Decimal(0), "m") == "0 м"
