import importlib.util
import json
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy as sa
from conftest import make_material, make_project
from fastapi.testclient import TestClient

from app.api.deps import get_current_user
from app.api.routes import router
from app.core.staff import ALLOWED
from app.main import app

API = "/api/v1"


def order(c, **body):
    r = c.post(f"{API}/orders", json={"client_name": "Айгуль", **body})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def staff(auth_client):
    """Помощник со своим браузером. Логин уникальный, чтобы тесты не мешали друг другу."""
    name = f"helper-{uuid4().hex[:8]}"
    r = auth_client.post(f"{API}/staff", json={"username": name, "password": "helper-pass", "display_name": "Вера"})
    assert r.status_code == 200, r.text
    r0 = r.json()
    c = TestClient(app)
    r = c.post(f"{API}/auth/login", json={"username": name, "password": "helper-pass"})
    assert r.status_code == 200, r.text
    c.headers.update({"X-CSRF-Token": c.cookies.get("swatch_csrf")})
    c.username = name
    c.staff_id = r0["id"]
    return c


def test_staff_sees_orders_but_not_money_inside(auth_client, staff):
    project = make_project(auth_client, "Жакет с секретом")
    assert auth_client.post(f"{API}/projects/{project['id']}/expenses",
                            json={"name": "Фурнитура", "amount": "777"}).status_code == 200
    o = order(auth_client, project_ids=[project["id"]], total_price="50000", assignee="Гуля", assignee_rate="4321.17")
    me = staff.get(f"{API}/auth/me").json()
    assert me["role"] == "staff" and me["display_name"] == "Вера" and me["settings"]["work_mode"] == "orders"
    assert "hourly_rate" not in json.dumps(me)
    for path in ("orders", f"orders/{o['id']}", "projects", "bootstrap", "clients"):
        r = staff.get(f"{API}/{path}")
        assert r.status_code == 200, (path, r.text)
        for hidden in ("cost", "profit", "rate", "margin", "assignee_due", "4321.17", "markup"):
            assert hidden not in r.text, (path, hidden)
    assert staff.get(f"{API}/orders/{o['id']}").json()["total_price"] == 50000


def test_staff_has_no_other_doors(auth_client, staff):
    """Каждый адрес, где нужен вход, закрыт, если его нет в списке. Новый адрес закрыт сам собой."""
    def needs_user(dep):
        return dep.call is get_current_user or any(needs_user(d) for d in dep.dependencies)
    closed, opened = [], set()
    for route in router.routes:
        for method in route.methods - {"HEAD"}:
            short = f"{method} {route.path}"
            if short in ALLOWED:
                opened.add(short)
            elif needs_user(route.dependant):
                r = staff.request(method, API + route.path.replace("{", "").replace("}", ""), json={})
                assert r.status_code == 403 and "owner_only" in r.text, (short, r.status_code, r.text[:200])
                closed.append(short)
    assert len(closed) > 100 and opened == ALLOWED


def test_staff_takes_payment_but_cannot_refund_or_set_rate(auth_client, staff):
    o = order(auth_client, total_price="10000", assignee="Гуля", assignee_rate="500")
    url = f"{API}/orders/{o['id']}"
    assert staff.post(f"{url}/payments", json={"amount": "4000", "method": "cash"}).status_code == 200
    assert auth_client.get(url).json()["payments"][0]["author"] == "Вера"
    assert staff.post(f"{url}/payments", json={"amount": "-1000"}).status_code == 403
    assert staff.patch(url, json={"prepayment": "0"}).status_code == 403
    assert staff.patch(url, json={"status": "cancelled", "refund": True}).status_code == 403
    assert staff.patch(url, json={"assignee_rate": "9999", "notes": "позвонить"}).status_code == 200
    after = auth_client.get(url).json()
    assert after["assignee_rate"] == 500 and after["notes"] == "позвонить" and after["prepayment"] == 4000


def test_staff_password_change_and_removal_close_the_session(auth_client, staff):
    url = f"{API}/staff/{staff.staff_id}"
    assert staff.patch(url, json={"password": "new-password"}).status_code == 403
    assert auth_client.patch(url, json={"password": "короткий"[:5]}).status_code == 400
    assert staff.get(f"{API}/orders").status_code == 200
    assert auth_client.patch(url, json={"password": "another-pass"}).status_code == 200
    assert staff.get(f"{API}/orders").status_code == 401
    assert auth_client.delete(url).status_code == 200
    r = TestClient(app).post(f"{API}/auth/login", json={"username": staff.username, "password": "another-pass"})
    assert r.status_code in (400, 401, 403)


def test_item_prices_survive_edits_and_repeat(auth_client):
    a, b = make_project(auth_client, "Пиджак"), make_project(auth_client, "Брюки")
    o = order(auth_client, project_ids=[a["id"], b["id"]], total_price="70000",
              project_prices={a["id"]: "45000", b["id"]: "25000"}, windows=[{"name": "Кухня", "width": 180, "height": 240}])
    url = f"{API}/orders/{o['id']}"
    auth_client.patch(url, json={"notes": "x"})
    saved = auth_client.patch(url, json={"project_prices": {b["id"]: "20000"}}).json()
    assert [p["price"] for p in saved["projects"]] == [45000, 20000]
    copy = auth_client.post(f"{url}/repeat").json()
    assert [p["price"] for p in copy["projects"]] == [45000, 20000]
    assert copy["windows"] == [{"name": "Кухня", "width": 180, "height": 240}]
    assert {p["id"] for p in copy["projects"]}.isdisjoint({a["id"], b["id"]})


def test_piecework_is_an_expense_and_gets_paid(auth_client):
    a, b = make_project(auth_client, "Форма верх"), make_project(auth_client, "Форма низ")
    o = order(auth_client, project_ids=[a["id"], b["id"]], quantity=3, assignee="Роза", assignee_rate="333.33")
    url = f"{API}/orders/{o['id']}"

    def expenses():
        return [Decimal(str(e["amount"])) for p in (a, b)
                for e in auth_client.get(f"{API}/projects/{p['id']}").json()["expenses"]]
    assert sum(expenses()) == Decimal("999.99") and len(expenses()) == 2
    e = auth_client.get(f"{API}/projects/{a['id']}").json()["expenses"][0]
    assert auth_client.delete(f"{API}/projects/{a['id']}/expenses/{e['id']}").status_code == 409
    auth_client.patch(url, json={"quantity": 2})
    assert sum(expenses()) == Decimal("666.66")

    def roza():
        return next(x for x in auth_client.get(f"{API}/piecework").json() if x["name"] == "Роза")
    assert roza()["in_work"] == 666.66 and roza()["unpaid"] == 0
    assert auth_client.post(f"{API}/piecework/pay", json={"order_ids": [o["id"]]}).status_code == 409
    auth_client.patch(url, json={"status": "ready"})
    assert roza()["unpaid"] == 666.66
    assert auth_client.post(f"{API}/piecework/pay", json={"order_ids": [o["id"]]}).status_code == 200
    assert roza()["unpaid"] == 0 and roza()["paid"] == 666.66
    assert auth_client.patch(url, json={"assignee": "Другая"}).status_code == 409
    auth_client.post(f"{API}/piecework/pay", json={"order_ids": [o["id"]], "undo": True})
    assert auth_client.patch(url, json={"assignee": ""}).status_code == 200
    assert expenses() == []


def test_batches_are_told_ahead_and_surplus_returns(auth_client):
    m = make_material(auth_client, "Бязь партиями", qty="5", unit_cost="1000")
    r = auth_client.post(f"{API}/materials/{m['id']}/batches", json={"qty": "10", "unit": "m", "unit_cost": "1600"})
    assert r.status_code == 200, r.text
    take = auth_client.get(f"{API}/materials/{m['id']}/take", params={"qty": "12"}).json()
    assert [(x["qty"], x["unit_cost"]) for x in take["parts"]] == [(5, 1000), (7, 1600)] and take["missing"] == 0
    assert auth_client.get(f"{API}/materials/{m['id']}/take", params={"qty": "20"}).json()["missing"] == 5
    p = make_project(auth_client, "Комплект")
    r = auth_client.post(f"{API}/projects/{p['id']}/materials", json={"material_id": m["id"], "planned_qty": "8"})
    assert r.status_code == 200, r.text
    pm = auth_client.get(f"{API}/projects/{p['id']}").json()["materials"][0]
    r = auth_client.post(f"{API}/reservations", json={
        "project_id": p["id"], "material_id": m["id"], "qty": "8", "unit": "m", "project_material_id": pm["id"]})
    assert r.status_code == 200, r.text
    assert auth_client.patch(f"{API}/projects/{p['id']}/materials/{pm['id']}", json={"planned_qty": "6"}).status_code == 200
    # Отложено теперь 6 из 15: свободно 9, запрос на 10 без изделия упирается в 1
    assert auth_client.get(f"{API}/materials/{m['id']}/take", params={"qty": "10"}).json()["missing"] == 1


def test_migration_fixes_only_prices_set_by_stock(tmp_path):
    path = next(Path(__file__).parents[1].glob("migrations/versions/j0e1f2a3b4c5*.py"))
    spec = importlib.util.spec_from_file_location("mig", path)
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)
    from app.database.models import Base
    engine = sa.create_engine(f"sqlite:///{tmp_path}/m.db")
    Base.metadata.create_all(engine)
    T = Base.metadata.tables
    wrong, manual, active, mat = uuid4(), uuid4(), uuid4(), uuid4()
    with engine.begin() as conn:
        user = uuid4()
        rows = {}
        for pid, status, price in ((wrong, "completed", 1000), (manual, "completed", 1234), (active, "in_progress", 1000)):
            conn.execute(T["projects"].insert().values(id=pid, user_id=user, name="x", status=status))
            rows[pid] = uuid4()
            conn.execute(T["project_materials"].insert().values(
                id=rows[pid], user_id=user, project_id=pid, material_id=mat, planned_qty=8, planned_unit_cost=price))
            for qty, cost in ((6, 1000), (2, 2000)):
                conn.execute(T["material_consumptions"].insert().values(
                    id=uuid4(), user_id=user, project_id=pid, material_id=mat, actual_qty=qty, unit="m", unit_cost_snapshot=cost))
        assert mig.fix_finished_plan_prices(conn) == 1
        pm = T["project_materials"]
        prices = {r.id: float(r.planned_unit_cost) for r in conn.execute(sa.select(pm.c.id, pm.c.planned_unit_cost))}
    assert (prices[rows[wrong]], prices[rows[manual]], prices[rows[active]]) == (1250, 1234, 1000)


def test_price_change_leaves_trace_and_cancelled_order_can_be_refunded(auth_client, staff):
    o = order(auth_client, total_price="60000")
    url = f"{API}/orders/{o['id']}"
    assert staff.post(f"{url}/payments", json={"amount": "10000", "method": "cash"}).status_code == 200
    r = staff.patch(url, json={"total_price": "40000", "notes": "скидка"})
    assert r.status_code == 200 and "price_log" not in r.text
    staff.patch(url, json={"notes": "цена та же", "total_price": "40000"})
    log = auth_client.get(url).json()["price_log"]
    assert [(x["old"], x["new"], x["author"]) for x in log] == [(60000, 40000, "Вера")]
    copy = auth_client.post(f"{url}/repeat", json={"total_price": "45000"}).json()
    assert copy["total_price"] == 45000 and copy["price_log"] == []

    assert staff.patch(url, json={"status": "cancelled"}).json()["prepayment"] == 10000
    assert staff.patch(url, json={"refund": True}).status_code == 403
    back = auth_client.patch(url, json={"refund": True}).json()
    assert back["prepayment"] == 0 and [(p["amount"], p["method"]) for p in back["payments"]].count((-10000, "cash")) == 1
    assert auth_client.patch(url, json={"refund": True}).json()["prepayment"] == 0
    assert staff.get(f"{API}/auth/me").json()["studio_name"] == auth_client.get(f"{API}/auth/me").json()["display_name"]


def test_zero_window_is_rejected(auth_client):
    r = auth_client.post(f"{API}/orders", json={"client_name": "Айгуль", "windows": [{"name": "Кухня", "width": 120, "height": 0}]})
    assert r.status_code == 422, r.text


def test_item_quantity_splits_piecework_and_undo_takes_last_payout(auth_client):
    a, b = make_project(auth_client, "Китель"), make_project(auth_client, "Колпак")
    o = order(auth_client, project_ids=[a["id"], b["id"]], quantity=12, total_price="135000", assignee="Сауле", assignee_rate="1000",
              project_prices={a["id"]: "120000", b["id"]: "15000"}, project_quantities={a["id"]: 9, b["id"]: 3}, status="ready")
    assert [x["quantity"] for x in o["projects"]] == [9, 3]
    url = f"{API}/orders/{o['id']}"
    assert [x["quantity"] for x in auth_client.patch(url, json={"notes": "x"}).json()["projects"]] == [9, 3]
    spent = [auth_client.get(f"{API}/projects/{x['id']}").json()["expenses"][0]["amount"] for x in (a, b)]
    assert spent == [9000, 3000]
    assert [x["quantity"] for x in auth_client.post(f"{url}/repeat", json={}).json()["projects"]] == [9, 3]

    def pay(**body):
        r = auth_client.post(f"{API}/piecework/pay", json={"order_ids": [o["id"]], **body})
        assert r.status_code == 200, r.text
        return next(y for x in r.json() for y in x["orders"] if y["id"] == o["id"])
    assert pay()["paid"] == 12000
    auth_client.patch(url, json={"assignee_rate": "1500"})
    assert (pay()["paid"], pay()["last_paid"]) == (18000, 6000)
    assert pay(undo=True)["paid"] == 12000
    assert pay(undo=True)["paid"] == 0


def test_client_requisites_are_kept(auth_client, staff):
    o = order(auth_client, client_name="ТОО Клиника")
    r = staff.patch(f"{API}/clients/{o['client_id']}", json={"requisites": "БИН 1"})
    assert r.status_code == 200 and staff.get(f"{API}/clients/{o['client_id']}").json()["requisites"] == "БИН 1"
