"""Деньги заказа: история оплат, выдача с долгом, отмена, поиск, планы на день."""
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.main import app

API = "/api/v1"


@pytest.fixture
def auth_client(client):
    """Своя пустая мастерская на каждый тест: суммы считаем точно."""
    with TestClient(app) as c:
        name = f"u{uuid.uuid4().hex[:10]}"
        r = c.post(f"{API}/auth/register", json={"username": name, "email": f"{name}@example.com", "password": "secret-password"})
        assert r.status_code == 200, r.text
        c.headers.update({"X-CSRF-Token": c.cookies.get("swatch_csrf")})
        yield c


def make(c, **kw):
    r = c.post(f"{API}/orders", json={"client_name": "Айгуль", "total_price": "100", "prepayment": "30", **kw})
    assert r.status_code == 200, r.text
    return r.json()


def test_payment_history_and_late_payment(auth_client):
    c = auth_client
    o = make(c)
    assert [p["amount"] for p in o["payments"]] == [30]
    url = f"{API}/orders/{o['id']}"
    assert c.patch(url, json={"status": "issued"}).json()["balance_due"] == 70
    o = c.post(f"{url}/payments", json={"amount": "50", "method": "cash"}).json()
    assert (o["prepayment"], o["balance_due"]) == (80, 20)
    assert c.post(f"{url}/payments", json={"amount": "21"}).status_code == 400
    # прежний способ: прислали итог, в историю попала разница
    o = c.patch(url, json={"prepayment": "100"}).json()
    assert [p["amount"] for p in o["payments"]] == [30, 50, 20]
    o = c.delete(f"{url}/payments/{o['payments'][1]['id']}").json()
    assert (o["prepayment"], o["balance_due"]) == (50, 50)
    # правка без денег историю не трогает
    assert len(c.patch(url, json={"notes": "x"}).json()["payments"]) == 2
    assert c.get(f"{API}/analytics?period=day").json()["orders"]["paid"] == 50


def test_cancel_keeps_or_returns_money_and_frees_fabric(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "Портьера", "qty": "10", "unit": "m",
                                               "material_type": "fabric", "unit_cost": "5"}).json()
    p = c.post(f"{API}/projects", json={"name": "Шторы"}).json()
    c.post(f"{API}/projects/{p['id']}/materials", json={"material_id": m["id"], "planned_qty": "6", "unit": "m"})
    r = c.post(f"{API}/reservations", json={"project_id": p["id"], "material_id": m["id"], "qty": "6", "unit": "m"})
    assert r.status_code == 200, r.text
    o = make(c, project_ids=[p["id"]])
    o = c.patch(f"{API}/orders/{o['id']}", json={"status": "cancelled", "cancel_projects": True}).json()
    assert (o["balance_due"], o["prepayment"]) == (0, 30)
    assert c.get(f"{API}/analytics?period=month").json()["orders"]["paid"] == 30
    assert c.get(f"{API}/materials/{m['id']}").json()["free_qty"] == 10
    o2 = make(c)
    o2 = c.patch(f"{API}/orders/{o2['id']}", json={"status": "cancelled", "refund": True}).json()
    assert [x["amount"] for x in o2["payments"]] == [30, -30] and o2["prepayment"] == 0
    # возврат нельзя осиротить
    assert c.delete(f"{API}/orders/{o2['id']}/payments/{o2['payments'][0]['id']}").status_code == 409


def test_search_by_phone_digits_and_notes(auth_client):
    c = auth_client
    make(c, contact="+7 701 555-17-20", notes="Абая 15")
    for q in ("1720", "5551720", "87015551720", "+7701555", "17-20", "абая"):
        assert len(c.get(f"{API}/orders", params={"q": q}).json()["items"]) == 1, q
    for q in ("1721", "17"):
        assert len(c.get(f"{API}/orders", params={"q": q}).json()["items"]) == (1 if q == "17" else 0), q


def test_day_and_week_plan_with_visits(auth_client):
    c = auth_client
    now = datetime.now(UTC)
    fit = make(c, client_name="Примерка", deadline=(now + timedelta(days=40)).isoformat())
    due = make(c, client_name="Сдача", deadline=(now + timedelta(days=3)).isoformat())
    url = f"{API}/orders/{fit['id']}/visits"
    v = c.post(url, json={"title": "", "starts_at": now.isoformat()}).json()["visits"][0]
    assert v["title"] == "Примерка"
    names = lambda f: [o["client_name"] for o in c.get(f"{API}/orders", params={"filter": f}).json()["items"]]
    assert names("today") == ["Примерка"]
    assert names("week") == ["Примерка", "Сдача"]
    c.put(f"{url}/{v['id']}", json={"title": "Замер", "starts_at": now.isoformat(), "done": True})
    assert names("today") == []
    assert set(names("debt")) == {"Примерка", "Сдача"}
    assert c.delete(f"{url}/{v['id']}").json()["visits"] == []
    c.patch(f"{API}/orders/{due['id']}", json={"deadline": (now - timedelta(days=3)).isoformat()})
    assert names("overdue") == ["Сдача"]
    c.patch(f"{API}/orders/{due['id']}", json={"status": "ready"})
    assert names("overdue") == [] and c.get(f"{API}/orders/summary").json()["overdue"] == 0


def test_backdated_work_moves_order_into_work(auth_client):
    c = auth_client
    p = c.post(f"{API}/projects", json={"name": "Костюм"}).json()
    o = make(c, project_ids=[p["id"]])
    day = datetime.now(UTC) - timedelta(days=60)
    body = {"project_id": p["id"], "duration_seconds": 7200}
    s = c.post(f"{API}/work-sessions/manual", json={**body, "at": day.isoformat()}).json()
    assert s["created_at"][:10] == day.date().isoformat()
    assert c.get(f"{API}/analytics?period=month").json()["total_work_seconds"] == 0
    assert c.get(f"{API}/orders/{o['id']}").json()["status"] == "in_work"
    future = (datetime.now(UTC) + timedelta(days=5)).isoformat()
    assert c.post(f"{API}/work-sessions/manual", json={**body, "at": future}).status_code == 400


def test_exports_backup_and_purge(auth_client):
    c = auth_client
    o = make(c, contact="+7 701 555-17-20")
    c.post(f"{API}/orders/{o['id']}/visits", json={"starts_at": datetime.now(UTC).isoformat()})
    text = c.get(f"{API}/export/orders.csv").content.decode("utf-8-sig")
    assert "Айгуль;+7 701 555-17-20;" in text and ";100;30;70;" in text
    assert "Айгуль" in c.get(f"{API}/export/payments.csv").content.decode("utf-8-sig")
    backup = c.get(f"{API}/backup/export").content
    c.delete(f"{API}/orders/{o['id']}")
    assert c.delete(f"{API}/trash/order/{o['id']}").status_code == 200
    imported = c.post(f"{API}/backup/import", content=backup).json()["imported"]
    assert imported["order_payments"] == 1 and imported["order_visits"] == 1
    assert len(c.get(f"{API}/orders/{o['id']}").json()["payments"]) == 1


def test_order_in_work_starts_its_only_project(auth_client):
    c = auth_client
    ids = [c.post(f"{API}/projects", json={"name": n}).json()["id"] for n in ("Один", "Два", "Три")]
    for name, linked in (("Одно", ids[:1]), ("Два сразу", ids[1:])):
        o = c.post(f"{API}/orders", json={"client_name": name, "project_ids": linked}).json()
        c.patch(f"{API}/orders/{o['id']}", json={"status": "in_work"})
    assert [c.get(f"{API}/projects/{i}").json()["status"] for i in ids] == ["in_progress", "idea", "idea"]


def test_issue_completes_projects_and_revive_restores(auth_client):
    c = auth_client
    cat = c.get(f"{API}/categories").json()[0]["id"]
    mat = c.post(f"{API}/materials/quick", json={"name": "Габардин выдачи", "qty": "10", "unit": "m", "unit_cost": "100",
                                                 "category_id": cat, "material_type": "fabric", "width_mm": 1500}).json()
    p = c.post(f"{API}/projects", json={"name": "Юбка выдачи"}).json()
    c.post(f"{API}/projects/{p['id']}/materials", json={"material_id": mat["id"], "planned_qty": "3", "unit": "m"})
    c.post(f"{API}/projects/{p['id']}/reservations",
           json={"project_id": p["id"], "material_id": mat["id"], "qty": "3", "unit": "m"}).raise_for_status()
    o = c.post(f"{API}/orders", json={"client_name": "Выдача", "project_ids": [p["id"]], "total_price": "1000",
                                      "prepayment": "400", "payment_method": "card"}).json()
    assert (o["payments"][0]["method"], o["payments"][0]["note"]) == ("card", "Предоплата")
    url = f"{API}/orders/{o['id']}"
    assert c.patch(url, json={"status": "cancelled", "cancel_projects": True}).json()["profit"] is None
    assert c.patch(url, json={"status": "new"}).json()["projects"][0]["status"] == "idea"
    c.post(f"{API}/projects/{p['id']}/reservations",
           json={"project_id": p["id"], "material_id": mat["id"], "qty": "3", "unit": "m"}).raise_for_status()
    r = c.patch(url, json={"status": "issued", "prepayment": "1000", "payment_method": "cash", "complete_projects": True})
    assert r.status_code == 200, r.text
    got = r.json()
    assert (got["projects"][0]["status"], got["profit"], got["balance_due"]) == ("completed", 700, 0)
    m = c.get(f"{API}/materials/{mat['id']}").json()
    assert (float(m["actual_qty"]), float(m["reserved_qty"])) == (7, 0)
    by = c.get(f"{API}/analytics?period=day").json()["orders"]["paid_by_method"]
    assert by["cash"] >= 600 and by["card"] >= 400


def test_deficit_purchase_is_shared_by_need(auth_client):
    c = auth_client
    cat = c.get(f"{API}/categories").json()[0]["id"]
    mat = c.post(f"{API}/materials/quick", json={"name": "Портьера дележа", "qty": "1", "unit": "m", "unit_cost": "100",
                                                 "category_id": cat, "material_type": "fabric", "width_mm": 1500}).json()
    ids = []
    for name, need, days in (("Позже", "2", 9), ("Раньше", "12", 2)):
        p = c.post(f"{API}/projects", json={"name": name}).json()
        c.post(f"{API}/projects/{p['id']}/materials", json={"material_id": mat["id"], "planned_qty": need, "unit": "m"})
        c.post(f"{API}/orders", json={"client_name": name, "project_ids": [p["id"]],
                                      "deadline": (datetime.now(UTC) + timedelta(days=days)).isoformat()})
        ids.append(p["id"])
    when = (datetime.now(UTC) - timedelta(days=5)).isoformat()
    c.post(f"{API}/shopping/purchase-deficit", json={"material_id": mat["id"], "qty": "13", "unit": "m", "unit_cost": "90",
           "project_id": ids[0], "reserve_for_project": True}).raise_for_status()
    reserved = [float(c.get(f"{API}/projects/{i}").json()["materials"][0]["reserved_qty"]) for i in ids]
    assert reserved == [1, 12]  # срочному всё, второму остаток, ещё 1 м свободно лежал на складе
    c.post(f"{API}/materials/{mat['id']}/batches", json={"qty": "5", "unit": "m", "unit_cost": "80", "supplier": "ТОО Юг",
                                                         "purchased_at": when}).raise_for_status()
    csv = c.get(f"{API}/export/stock-movements.csv").text
    day = datetime.fromisoformat(when).strftime("%d.%m.%Y")
    assert any("ТОО Юг" in line and line.lstrip("\ufeff").startswith(day) for line in csv.splitlines())
