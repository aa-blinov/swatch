"""Деньги заказа: история оплат, выдача с долгом, отмена, поиск, планы на день."""
import uuid
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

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


def test_refund_goes_back_by_same_methods(auth_client):
    c = auth_client
    o = make(c, payment_method="cash")
    c.post(f"{API}/orders/{o['id']}/payments", json={"amount": "50", "method": "card"})
    o = c.patch(f"{API}/orders/{o['id']}", json={"status": "cancelled", "refund": True}).json()
    assert o["prepayment"] == 0
    by = {}
    for p in o["payments"]:
        by[p["method"]] = by.get(p["method"], 0) + p["amount"]
    assert by == {"cash": 0, "card": 0} and len(o["payments"]) == 4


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
    day = c.get(f"{API}/analytics?period=day").json()["orders"]
    by = day["paid_by_method"]
    assert sum(x["amount"] for x in day["payments"]) == day["paid"]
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


def test_unrecorded_work_and_fabric_do_not_become_profit(auth_client):
    c = auth_client
    c.patch(f"{API}/settings", json={"hourly_rate": "10"})
    m = c.post(f"{API}/materials/quick", json={"name": "Хлопок", "qty": "10", "unit": "m",
                                               "material_type": "fabric", "unit_cost": "5"}).json()
    p = c.post(f"{API}/projects", json={"name": "Платье", "hourly_rate": "10", "planned_duration_seconds": 7200}).json()
    c.post(f"{API}/projects/{p['id']}/materials", json={"material_id": m["id"], "planned_qty": "4", "unit": "m"})
    url = f"{API}/orders/{make(c, project_ids=[p['id']])['id']}"
    o = c.patch(url, json={"status": "issued", "complete_projects": True}).json()
    # 100 минус 20 за ткань и 20 за работу, а не все 100
    assert (o["profit"], o["profit_basis"]) == (60, "snapshot")
    cost = c.get(f"{API}/projects/{p['id']}/cost").json()
    assert cost["labor_from_plan"] and cost["materials_from_plan"] and cost["actual_total"] == 40
    # списали один материал из двух: второй берём из плана, записанный не двоится
    m2 = c.post(f"{API}/materials/quick", json={"name": "Подклад", "qty": "10", "unit": "m", "unit_cost": "3"}).json()
    c.post(f"{API}/projects/{p['id']}/materials", json={"material_id": m2["id"], "planned_qty": "2", "unit": "m"})
    c.post(f"{API}/projects/{p['id']}/consumptions", json={"material_id": m["id"], "actual_qty": "3", "unit": "m"})
    assert c.get(f"{API}/projects/{p['id']}/cost").json()["fact_materials"] == 21
    # выдали по ошибке: изделие снова в работе, прибыль снова плановая
    o = c.patch(url, json={"status": "in_work"}).json()
    assert (o["projects"][0]["status"], o["profit_basis"]) == ("in_progress", "planned")


def test_prepayment_without_price_and_method_fix(auth_client):
    c = auth_client
    o = make(c, total_price=None)
    assert (o["prepayment"], o["balance_due"]) == (30, None)
    o = c.put(f"{API}/orders/{o['id']}/payments/{o['payments'][0]['id']}/method", json={"method": "card"}).json()
    assert o["payments"][0]["method"] == "card"


def test_material_usage_names_project_and_client(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "Шерсть", "qty": "10", "unit": "m", "unit_cost": "5"}).json()
    p = c.post(f"{API}/projects", json={"name": "Костюм"}).json()
    make(c, project_ids=[p["id"]])
    r = c.post(f"{API}/projects/{p['id']}/consumptions", json={"material_id": m["id"], "actual_qty": "2", "unit": "m"})
    assert r.status_code == 200, r.text
    usage = c.get(f"{API}/materials/{m['id']}").json()["usage"]
    assert (usage[0]["project_name"], usage[0]["client_name"]) == ("Костюм", "Айгуль")


def test_consumption_cuts_only_its_own_batch(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "ТиСи", "qty": "10", "unit": "m", "material_type": "fabric",
                                               "unit_cost": "5", "width_mm": 1500}).json()
    # вторая партия старше по дате и без отреза: списываем с неё, чужой отрез цел
    r = c.post(f"{API}/materials/{m['id']}/batches", json={"qty": "4", "unit": "m", "unit_cost": "6",
                                                           "purchased_at": "2020-01-01T00:00:00Z"})
    assert r.status_code == 200, r.text
    p = c.post(f"{API}/projects", json={"name": "Халат"}).json()
    c.post(f"{API}/projects/{p['id']}/consumptions", json={"material_id": m["id"], "actual_qty": "2", "unit": "m"})
    m = c.get(f"{API}/materials/{m['id']}").json()
    left = sorted(b["remaining_qty"] for b in m["batches"])
    assert left == [2, 10]
    assert [x["remaining_length_mm"] for x in m["cuts"]] == [10000]


def test_manual_consumption_reduces_reservation_of_another_batch(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "ТиСи белая", "qty": "140", "unit": "m",
                                               "material_type": "fabric", "unit_cost": "5"}).json()
    c.post(f"{API}/materials/{m['id']}/batches", json={"qty": "50", "unit": "m", "unit_cost": "6",
                                                       "purchased_at": "2020-01-01T00:00:00Z"})
    p = c.post(f"{API}/projects", json={"name": "Халаты"}).json()
    c.post(f"{API}/projects/{p['id']}/materials", json={"material_id": m["id"], "planned_qty": "60", "unit": "m"})
    o = make(c, project_ids=[p["id"]])
    # 60 м влезают только в новую партию, 25 м влезли бы и в старую
    r = c.post(f"{API}/reservations", json={"project_id": p["id"], "material_id": m["id"], "qty": "60", "unit": "m"})
    assert r.status_code == 200, r.text
    c.post(f"{API}/projects/{p['id']}/consumptions", json={"material_id": m["id"], "actual_qty": "25", "unit": "m"})
    now = c.get(f"{API}/materials/{m['id']}").json()
    assert sorted(b["remaining_qty"] for b in now["batches"]) == [50, 115] and now["free_qty"] == 130
    # списали явно из старой партии: отложенное в новой тоже уменьшается
    old = next(b["id"] for b in now["batches"] if b["remaining_qty"] == 50)
    c.post(f"{API}/projects/{p['id']}/consumptions",
           json={"material_id": m["id"], "actual_qty": "5", "unit": "m", "batch_id": old})
    assert c.patch(f"{API}/orders/{o['id']}", json={"status": "issued", "complete_projects": True}).status_code == 200
    now = c.get(f"{API}/materials/{m['id']}").json()
    assert sum(b["remaining_qty"] for b in now["batches"]) == 130 and now["free_qty"] == 130


def test_reserved_from_two_batches_is_issued_and_empties_cuts(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "Тюль", "qty": "45", "unit": "m", "material_type": "fabric",
                                               "unit_cost": "5", "width_mm": 2800}).json()
    c.post(f"{API}/materials/{m['id']}/batches", json={"qty": "10", "unit": "m", "unit_cost": "6"})
    p = c.post(f"{API}/projects", json={"name": "Шторы"}).json()
    pm = c.post(f"{API}/projects/{p['id']}/materials",
                json={"material_id": m["id"], "planned_qty": "48", "unit": "m"}).json()
    o = make(c, project_ids=[p["id"]])
    r = c.post(f"{API}/reservations", json={"project_id": p["id"], "material_id": m["id"], "qty": "48", "unit": "m",
                                            "project_material_id": pm["id"]})
    assert r.status_code == 200, r.text
    use = {"material_id": m["id"], "unit": "m", "project_material_id": pm["id"]}
    assert c.post(f"{API}/projects/{p['id']}/consumptions", json={**use, "actual_qty": "30"}).status_code == 200
    # чужую ткань и больше общего остатка всё так же нельзя
    assert c.post(f"{API}/projects/{p['id']}/consumptions", json={**use, "actual_qty": "26"}).status_code >= 400
    r = c.patch(f"{API}/orders/{o['id']}", json={"status": "issued", "complete_projects": True})
    assert r.status_code == 200, r.text
    now = c.get(f"{API}/materials/{m['id']}").json()
    assert sorted(b["remaining_qty"] for b in now["batches"]) == [0, 7] and now["free_qty"] == 7
    assert sum(x["remaining_length_mm"] for x in now["cuts"] if x["status"] == "active") <= 7000
    # убрали материал из изделия: вся ткань вернулась
    assert c.delete(f"{API}/projects/{p['id']}/materials/{pm['id']}").status_code == 200
    now = c.get(f"{API}/materials/{m['id']}").json()
    assert sorted(b["remaining_qty"] for b in now["batches"]) == [10, 45]


def test_plan_price_follows_reserved_batches(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "Лён", "qty": "20", "unit": "m", "material_type": "fabric",
                                               "unit_cost": "4000"}).json()
    c.post(f"{API}/materials/{m['id']}/batches", json={"qty": "10", "unit": "m", "unit_cost": "5000"})

    def planned(price):
        p = c.post(f"{API}/projects", json={"name": "Шторы"}).json()
        pm = c.post(f"{API}/projects/{p['id']}/materials", json={
            "material_id": m["id"], "planned_qty": "26", "unit": "m", "planned_unit_cost": price}).json()
        # отложить ещё не успели, а цена уже честная
        before = c.get(f"{API}/projects/{p['id']}").json()["cost"]["planned_materials"]
        assert round(before) == (110000 if price == "4000" else 106600)
        copy = c.post(f"{API}/projects/{p['id']}/duplicate", json={}).json()
        assert c.get(f"{API}/projects/{copy['id']}").json()["cost"]["planned_materials"] >= 106600
        for q in ("10", "16"):
            r = c.post(f"{API}/reservations", json={"project_id": p["id"], "material_id": m["id"], "qty": q, "unit": "m",
                                                    "project_material_id": pm["id"]})
            assert r.status_code == 200, r.text
        full = c.get(f"{API}/projects/{p['id']}").json()
        assert full["materials"][0]["reserved_qty"] == 26
        for r in c.get(f"{API}/reservations?status=active").json():
            c.delete(f"{API}/reservations/{r['id']}")
        return round(full["cost"]["planned_materials"]), full["materials"][0]["reserved_unit_cost"]

    assert planned("4000") == (110000, 4230.7692)
    # цену, введённую руками, не переписываем
    assert planned("4100")[0] == 106600


def test_number_repeat_overdue_and_issued_debt(auth_client):
    c = auth_client
    p = c.post(f"{API}/projects", json={"name": "Халаты"}).json()
    c.post(f"{API}/projects/{p['id']}/materials", json={"temp_name": "ТиСи", "planned_qty": "60", "unit": "m"})
    a = make(c, project_ids=[p["id"]], quantity=12, address="Абая 15", assignee="Айша", deadline="2020-01-05T12:00:00Z")
    b = c.post(f"{API}/orders/{a['id']}/repeat").json()
    assert (a["number"], b["number"]) == (1, 2)
    assert (b["client_id"], b["quantity"], b["address"], b["assignee"]) == (a["client_id"], 12, "Абая 15", "Айша")
    assert (b["prepayment"], b["payments"], b["deadline"], b["total_price"]) == (None, [], None, 100) or not b["prepayment"]
    assert [x["name"] for x in b["projects"]] == ["Халаты"] and b["project_ids"] != a["project_ids"]
    assert len(c.get(f"{API}/projects/{b['project_ids'][0]}").json()["materials"]) == 1

    def ids(**q):
        return [x["id"] for x in c.get(f"{API}/orders", params=q).json()["items"]]
    assert ids(q="№2") == [b["id"]] and ids(q="абая") and ids(q="айша")
    assert ids(filter="today") == [a["id"]] and ids(filter="week") == [a["id"]]
    assert ids(filter="issued_debt") == []
    # правка без новых полей их не стирает
    assert c.patch(f"{API}/orders/{a['id']}", json={"status": "issued"}).json()["quantity"] == 12
    assert ids(filter="issued_debt") == [a["id"]] and ids(filter="week") == []
    assert c.post(f"{API}/orders", json={"client_name": "Б", "quantity": 0}).status_code == 422
    assert "Абая 15" in c.get(f"{API}/export/orders.csv").text


def test_quantity_scales_plan_and_number_goes_first(auth_client):
    c = auth_client
    p = c.post(f"{API}/projects", json={"name": "Халаты", "planned_duration_seconds": 36000}).json()
    c.post(f"{API}/projects/{p['id']}/materials", json={"temp_name": "ТиСи", "planned_qty": "64", "unit": "m"})
    a = make(c, project_ids=[p["id"]], quantity=40, contact="+7 701 222 22 22")
    b = make(c)
    url = f"{API}/orders/{a['id']}"

    def plan():
        full = c.get(f"{API}/projects/{p['id']}").json()
        return full["materials"][0]["planned_qty"], full["planned_duration_seconds"]
    c.patch(url, json={"quantity": 20})
    assert plan() == (64, 36000)
    c.patch(url, json={"quantity": 60, "scale_projects": True})
    assert plan() == (192, 108000)
    assert [x["id"] for x in c.get(f"{API}/orders", params={"q": "2"}).json()["items"]] == [b["id"], a["id"]]


def test_consume_takes_shortest_fitting_cut(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "Тюль", "material_type": "fabric", "unit": "m", "qty": 10,
                                               "cuts": [{"length_mm": x, "width_mm": 3000} for x in (6000, 4000)]}).json()
    mine, other = (c.post(f"{API}/projects", json={"name": n}).json()["id"] for n in ("Шторы", "Чужое"))

    def cuts():
        return sorted((x["remaining_length_mm"], x["id"]) for x in c.get(f"{API}/materials/{m['id']}").json()["all_cuts"])

    def take(qty):
        r = c.post(f"{API}/projects/{mine}/consumptions", json={"material_id": m["id"], "actual_qty": qty, "unit": "m"})
        assert r.status_code == 200, r.text
    take(3)
    assert [x for x, _ in cuts()] == [1000, 6000]
    # отрез, отложенный под другое изделие, не трогаем
    r = c.post(f"{API}/reservations", json={"project_id": other, "material_id": m["id"], "cut_id": cuts()[0][1], "qty": 1, "unit": "m"})
    assert r.status_code == 200, r.text
    take(1)
    assert [x for x, _ in cuts()] == [1000, 5000]
    # целиком не хватает ни одного: чужой метр цел, остальное сходится со складом
    c.post(f"{API}/reservations", json={"project_id": other, "material_id": m["id"], "cut_id": cuts()[1][1], "qty": 1, "unit": "m"})
    take(4)
    assert [x for x, _ in cuts()] == [1000, 1000]


def test_consume_collects_from_several_cuts(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "Бортовка", "material_type": "fabric", "unit": "m", "qty": 3,
                                               "cuts": [{"length_mm": x, "width_mm": 900} for x in (1200, 1000, 800)]}).json()
    p = c.post(f"{API}/projects", json={"name": "Пиджак"}).json()
    r = c.post(f"{API}/projects/{p['id']}/consumptions", json={"material_id": m["id"], "actual_qty": 2.5, "unit": "m"})
    assert r.status_code == 200, r.text
    assert sum(x["remaining_length_mm"] for x in c.get(f"{API}/materials/{m['id']}").json()["all_cuts"]) == 500


def test_smaller_quantity_returns_reserved_fabric(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "ТиСи", "material_type": "fabric", "unit": "m", "qty": 100, "unit_cost": "1000"}).json()
    p = c.post(f"{API}/projects", json={"name": "Халаты", "planned_duration_seconds": 352000}).json()
    pm = c.post(f"{API}/projects/{p['id']}/materials", json={"material_id": m["id"], "planned_qty": "64", "unit": "m"}).json()
    for q in ("40", "24"):
        r = c.post(f"{API}/reservations", json={"project_id": p["id"], "material_id": m["id"], "qty": q, "unit": "m",
                                                "project_material_id": pm["id"]})
        assert r.status_code == 200, r.text
    o = make(c, project_ids=[p["id"]], quantity=40)
    url = f"{API}/orders/{o['id']}"

    def reserved():
        return c.get(f"{API}/projects/{p['id']}").json()["materials"][0]["reserved_qty"]
    c.patch(url, json={"quantity": 30, "scale_projects": True})
    assert reserved() == 48
    c.patch(url, json={"quantity": 20, "scale_projects": True})
    assert reserved() == 32
    c.patch(url, json={"quantity": 60, "scale_projects": True})
    assert reserved() == 32
    assert c.get(f"{API}/projects/{p['id']}").json()["planned_duration_seconds"] == 528000
    c.patch(url, json={"quantity": 20, "scale_projects": True})
    c.patch(url, json={"status": "issued", "complete_projects": True})
    assert c.get(f"{API}/materials/{m['id']}").json()["actual_qty"] == 68


def test_visits_follow_address_timezone_and_issue(auth_client):
    c = auth_client
    o = make(c, address="Достык 97")
    url = f"{API}/orders/{o['id']}"
    soon = datetime.now(UTC) + timedelta(hours=2)
    c.post(f"{url}/visits", json={"title": "Монтаж", "starts_at": soon.isoformat(), "note": "Достык 97, стремянка"})
    assert c.patch(url, json={"address": "Сатпаева 90"}).json()["visits"][0]["note"] == "Сатпаева 90, стремянка"

    def shown(**q):
        return len(c.get(f"{API}/orders", params=q).json()["items"])
    # отдали шторы, монтаж впереди: из плана он не пропадает
    c.patch(url, json={"status": "issued"})
    assert shown(filter="week", tz="Asia/Almaty") == 1 and shown(filter="week", tz="../etc") == 1
    c.patch(url, json={"status": "in_work"})
    full = c.post(f"{url}/visits", json={"title": "Примерка", "starts_at": soon.isoformat()}).json()
    fitting = next(v["id"] for v in full["visits"] if v["title"] == "Примерка")
    left = c.patch(url, json={"status": "issued", "drop_visits": [fitting]}).json()["visits"]
    assert [v["title"] for v in left] == ["Монтаж"]
    c.delete(f"{url}/visits/{left[0]['id']}")
    assert shown(filter="week") == 0
    # 23:30 по часам устройства это ещё сегодня, хотя в мастерской уже завтра
    far = make(c)
    now = datetime.now(ZoneInfo("Pacific/Honolulu"))
    late = now.replace(hour=23, minute=30)
    c.post(f"{API}/orders/{far['id']}/visits", json={"title": "Выезд", "starts_at": late.isoformat()})
    assert shown(filter="today", tz="Pacific/Honolulu") == 1


def test_reserved_batches_are_consumed_and_priced(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "Саржа", "material_type": "fabric", "unit": "m", "qty": 34, "unit_cost": "2500"}).json()
    r = c.post(f"{API}/materials/{m['id']}/batches", json={"qty": "60", "unit": "m", "unit_cost": "3000"})
    assert r.status_code == 200, r.text
    batches = {b["unit_cost"]: b["id"] for b in c.get(f"{API}/materials/{m['id']}").json()["batches"]}
    p = c.post(f"{API}/projects", json={"name": "Комбинезоны"}).json()
    pm = c.post(f"{API}/projects/{p['id']}/materials", json={"material_id": m["id"], "planned_qty": "80", "unit": "m"}).json()
    o = make(c, project_ids=[p["id"]], quantity=50)
    for cost, q in ((2500, "34"), (3000, "46")):
        r = c.post(f"{API}/reservations", json={"project_id": p["id"], "material_id": m["id"], "qty": q, "unit": "m",
                                                "batch_id": batches[cost], "project_material_id": pm["id"]})
        assert r.status_code == 200, r.text

    def cost(key):
        return round(c.get(f"{API}/projects/{p['id']}").json()["cost"][key])
    assert cost("planned_materials") == 34 * 2500 + 46 * 3000
    c.patch(f"{API}/orders/{o['id']}", json={"quantity": 25, "scale_projects": True})
    assert cost("planned_materials") == 103000
    # окно завершения партию не называет: уйти должно отложенное, хотя вторая вместила бы всё
    def finish(qty, **kw):
        r = c.post(f"{API}/projects/{p['id']}/complete", json={**kw, "consumptions": [
            {"material_id": m["id"], "actual_qty": qty, "unit": "m", "project_material_id": pm["id"]}]})
        assert r.status_code == 200, r.text
        return r.json()
    # окно обещает ровно то, что спишется, и само ничего не списывает
    assert finish(50, preview=True)["materials"] == 34 * 2500 + 16 * 3000
    assert cost("actual_materials") == 0 and c.get(f"{API}/materials/{m['id']}").json()["actual_qty"] == 94
    finish(40)
    assert cost("actual_materials") == 103000


def test_archive_keeps_money_and_profit(auth_client):
    c = auth_client
    p = c.post(f"{API}/projects", json={"name": "Юбка"}).json()
    o = make(c, project_ids=[p["id"]])
    c.post(f"{API}/orders/{o['id']}/payments", json={"amount": 70, "method": "cash"})
    c.patch(f"{API}/orders/{o['id']}", json={"status": "issued", "complete_projects": True})

    def totals():
        x = c.get(f"{API}/analytics?period=day").json()["orders"]
        return [x[k] for k in ("paid", "paid_by_method", "revenue", "profit_fact")] + [len(x["payments"])]
    before = totals()
    assert before[0] == 100
    c.patch(f"{API}/orders/{o['id']}", json={"archived": True})
    assert totals() == before


def test_purchase_reprices_automatic_plan_only(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "Сукно", "material_type": "fabric", "unit": "m", "qty": 30, "unit_cost": "8000"}).json()
    ids = []
    for price in (None, "9000"):
        p = c.post(f"{API}/projects", json={"name": "Кафе"}).json()
        c.post(f"{API}/projects/{p['id']}/materials", json={
            "material_id": m["id"], "planned_qty": "60", "unit": "m", "planned_unit_cost": price})
        ids.append(p["id"])
    c.post(f"{API}/reservations", json={"project_id": ids[0], "material_id": m["id"], "qty": "30", "unit": "m"})

    def plan(pid):
        return round(c.get(f"{API}/projects/{pid}").json()["cost"]["planned_materials"])
    assert [plan(x) for x in ids] == [480000, 540000]
    for q, cost in (("20", "3000"), ("25", "4000")):
        r = c.post(f"{API}/materials/{m['id']}/batches", json={"qty": q, "unit": "m", "unit_cost": cost})
        assert r.status_code == 200, r.text
    # автоматическая цена следует за складом, введённая руками остаётся
    assert [plan(x) for x in ids] == [340000, 540000]


def test_repeat_with_form_edits_is_one_step(auth_client):
    c = auth_client
    p1, p2 = (c.post(f"{API}/projects", json={"name": n}).json() for n in ("Халат", "Фартук"))
    c.post(f"{API}/projects/{p1['id']}/materials", json={"temp_name": "ТиСи", "planned_qty": "60", "unit": "m"})
    a = make(c, project_ids=[p1["id"], p2["id"]], quantity=12)
    url = f"{API}/orders/{a['id']}"
    b = c.post(f"{url}/repeat", json={
        "project_ids": [p1["id"]], "current_project_id": p1["id"], "quantity": 24, "scale_projects": True,
        "total_price": 200, "deadline": "2030-01-05T12:00:00Z"}).json()
    assert (b["quantity"], b["total_price"], b["deadline"][:10], b["number"]) == (24, 200, "2030-01-05", 2)
    assert [x["name"] for x in b["projects"]] == ["Халат"] and b["project_ids"][0] != p1["id"]
    assert c.get(f"{API}/projects/{b['project_ids'][0]}").json()["materials"][0]["planned_qty"] == 120
    assert c.get(f"{API}/projects/{p1['id']}").json()["materials"][0]["planned_qty"] == 60
    assert c.get(url).json()["project_ids"] == a["project_ids"]
    # ошибка в форме не оставляет ни заказа, ни копии изделия
    before = c.get(f"{API}/projects").json()["total"]
    assert c.post(f"{url}/repeat", json={"client_name": " "}).status_code >= 400
    assert len(c.get(f"{API}/orders").json()["items"]) == 2 and c.get(f"{API}/projects").json()["total"] == before


def test_bought_fabric_replaces_guessed_price(auth_client):
    c = auth_client
    p = c.post(f"{API}/projects", json={"name": "Плащ"}).json()
    c.post(f"{API}/projects/{p['id']}/materials", json={
        "temp_name": "Плащёвка", "planned_qty": "20", "unit": "m", "planned_unit_cost": "2000"})
    r = c.post(f"{API}/shopping/purchase-deficit", json={
        "name": "Плащёвка", "qty": "20", "unit": "m", "unit_cost": "3000", "material_type": "fabric",
        "project_id": p["id"], "reserve_for_project": True})
    assert r.status_code == 200, r.text
    assert c.get(f"{API}/projects/{p['id']}").json()["cost"]["planned_materials"] == 60000


def test_plan_quantity_edit_keeps_price_automatic(auth_client):
    c = auth_client
    m = c.post(f"{API}/materials/quick", json={"name": "Трикотаж", "qty": "9", "unit": "m", "material_type": "fabric",
                                               "unit_cost": "2000"}).json()
    c.post(f"{API}/materials/{m['id']}/batches", json={"qty": "5", "unit": "m", "unit_cost": "4000"})
    p = c.post(f"{API}/projects", json={"name": "Кофта"}).json()
    row = c.post(f"{API}/projects/{p['id']}/materials", json={"material_id": m["id"], "planned_qty": "31", "unit": "m"}).json()

    def full():
        return c.get(f"{API}/projects/{p['id']}").json()

    def edit(qty, price):
        r = c.patch(f"{API}/projects/{p['id']}/materials/{row['id']}", json={
            "material_id": m["id"], "planned_qty": qty, "unit": "m", "planned_unit_cost": price})
        assert r.status_code == 200, r.text
        return round(full()["cost"]["planned_materials"])
    # 9×2000 + 5×4000 + недостающие 21×4000
    assert edit("35", full()["materials"][0]["planned_unit_cost"]) == 122000
    c.post(f"{API}/materials/{m['id']}/batches", json={"qty": "30", "unit": "m", "unit_cost": "1000"})
    auto = round(full()["cost"]["planned_materials"])
    # одной партии на 35 м нет: идут по порядку, 9×2000 + 5×4000 + 21×1000
    assert auto == 59000
    # ручная остаётся и при правке метров, пустая возвращает расчёт
    assert edit("35", 1500) == 52500 and edit("20", 1500) == 30000
    assert edit("35", None) == auto


def test_currency_comes_from_settings(auth_client):
    auth_client.patch("/api/v1/settings", json={"currency": "USD"})
    order = auth_client.post("/api/v1/orders", json={"client_name": "Клиент", "total_price": 10}).json()
    assert order["currency"] == "USD"
    # Смена валюты мастерской не переписывает старый заказ
    auth_client.patch("/api/v1/settings", json={"currency": "EUR"})
    assert auth_client.patch(f"/api/v1/orders/{order['id']}", json={"notes": "x"}).json()["currency"] == "USD"
    project = auth_client.post("/api/v1/projects", json={"name": "Юбка"}).json()
    expense = auth_client.post(f"/api/v1/projects/{project['id']}/expenses", json={"name": "Молния", "amount": 2}).json()
    assert expense["currency"] == "EUR"
    material = auth_client.post("/api/v1/materials/quick", json={"name": "Лён"}).json()
    batch = auth_client.post(f"/api/v1/materials/{material['id']}/batches", json={"qty": 1, "unit": "m", "unit_cost": 5}).json()
    assert batch["currency"] == "EUR"
    assert auth_client.post("/api/v1/orders", json={"client_name": "К", "currency": "rub"}).json()["currency"] == "RUB"
