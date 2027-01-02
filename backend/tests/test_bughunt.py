"""Склад, деньги и доступ: случаи, которые раньше расходились или падали."""
import csv
import io
import json
import uuid
import zipfile
from datetime import UTC, datetime, timedelta

import pytest
from PIL import Image

from app.api.deps import authenticate_bearer_token
from app.core.security import token_hash
from app.database.models import McpToken, OrderPayment, User, WorkSession
from app.database.session import SessionLocal
from app.services.inventory import add_movement
from tests.conftest import make_material, make_project
from tests.test_account_protection import sign_up

A = "/api/v1"


@pytest.fixture
def c(auth_client):
    return sign_up()


def ok(r, status=200):
    assert r.status_code == status, r.text
    return r.json()


def adjust(c, mid, delta, status=200):
    return ok(c.post(f"{A}/stock-movements/adjustment", json={"material_id": mid, "qty_delta": delta, "unit": "m"}), status)


def spend(c, pid, mid, qty, status=200, **extra):
    return ok(c.post(f"{A}/projects/{pid}/consumptions", json={"material_id": mid, "actual_qty": qty, "unit": "m", **extra}), status)


def stock(c, mid):
    """Остаток, сумма по партиям и по отрезам всегда одно число."""
    m = ok(c.get(f"{A}/materials/{mid}"))
    assert sum(b["remaining_qty"] for b in m["batches"]) == pytest.approx(m["actual_qty"])
    assert sum(x["remaining_length_mm"] for x in m["cuts"]) == pytest.approx(m["actual_qty"] * 1000)
    return m


def test_manual_correction_reaches_batches_and_cuts(c):
    mid, pid = make_material(c)["id"], make_project(c)["id"]
    adjust(c, mid, "-5")
    spend(c, pid, mid, "3", 400)
    assert stock(c, mid)["actual_qty"] == 0
    adjust(c, mid, "7")
    spend(c, pid, mid, "7")
    assert stock(c, mid)["actual_qty"] == 0


def test_old_correction_without_batch_is_settled(c):
    mid, pid = make_material(c)["id"], make_project(c)["id"]
    with SessionLocal() as db:
        uid = uuid.UUID(ok(c.get(f"{A}/auth/me"))["id"])
        add_movement(db, user_id=uid, material_id=uuid.UUID(mid), type_="adjustment", qty=-4, unit="m")
        db.commit()
    spend(c, pid, mid, "3", 400)
    spend(c, pid, mid, "1")
    m = ok(c.get(f"{A}/materials/{mid}"))
    assert m["actual_qty"] == 0 and sum(b["remaining_qty"] for b in m["batches"]) == 0


def test_chosen_cut_decides_batch_and_price(c):
    mid, pid = make_material(c, unit_cost="1000")["id"], make_project(c)["id"]
    ok(c.post(f"{A}/materials/{mid}/batches", json={"qty": "5", "unit": "m", "unit_cost": "3000",
                                                   "cuts": [{"length_mm": 5000, "width_mm": 1500}]}))
    m = stock(c, mid)
    second = next(b["id"] for b in m["batches"] if b["unit_cost"] == 3000)
    cut = next(x["id"] for x in m["cuts"] if x["batch_id"] == second)
    assert spend(c, pid, mid, "4", cut_id=cut)["unit_cost_snapshot"] == 3000
    stock(c, mid)


def test_cut_is_not_promised_twice(c):
    mid = make_material(c)["id"]
    cut = stock(c, mid)["cuts"][0]["id"]
    a, b = make_project(c, "А")["id"], make_project(c, "Б")["id"]
    body = {"material_id": mid, "qty": "4", "unit": "m", "cut_id": cut}
    ok(c.post(f"{A}/projects/{a}/reservations", json={**body, "project_id": a}))
    ok(c.post(f"{A}/projects/{b}/reservations", json={**body, "project_id": b}), 400)
    spend(c, b, mid, "2", 400, cut_id=cut)
    spend(c, a, mid, "4", cut_id=cut)


def test_undo_of_consumption_from_two_cuts_returns_them(c):
    mid, pid = ok(c.post(f"{A}/materials/quick", json={
        "name": "Два куска", "material_type": "fabric", "qty": "5", "unit": "m", "unit_cost": "100", "width_mm": 1500,
        "cuts": [{"length_mm": 2000, "width_mm": 1500}, {"length_mm": 3000, "width_mm": 1500}]}))["id"], make_project(c)["id"]
    pm = ok(c.post(f"{A}/projects/{pid}/materials", json={"material_id": mid, "planned_qty": "4", "unit": "m"}))["id"]
    spend(c, pid, mid, "4", project_material_id=pm)
    stock(c, mid)
    ok(c.delete(f"{A}/projects/{pid}/materials/{pm}"))
    m = stock(c, mid)
    assert m["actual_qty"] == 5 and m["usage"] == []
    assert ok(c.get(f"{A}/analytics"))["consumed_material_value"] == 0


def test_same_shopping_item_is_bought_once_and_names_may_repeat(c):
    for _ in range(2):
        make_material(c, "Тёзка")
    item = ok(c.post(f"{A}/shopping", json={"name": "Тёзка", "qty": "2", "unit": "m"}))["id"]
    ok(c.patch(f"{A}/settings", json={"currency": "RUB"}))
    bought = ok(c.post(f"{A}/shopping/{item}/purchase", json={"qty": "2", "unit": "m", "unit_cost": "10"}))
    assert bought["batch"]["currency"] == "RUB"
    ok(c.post(f"{A}/shopping/{item}/purchase", json={"qty": "2", "unit": "m"}), 409)


def test_price_added_later_gets_into_purchases(c):
    mid = ok(c.post(f"{A}/materials/quick", json={"name": "Без цены", "qty": "2", "unit": "m"}))["id"]
    batch = ok(c.get(f"{A}/materials/{mid}"))["batches"][0]["id"]
    ok(c.patch(f"{A}/materials/{mid}/batches/{batch}", json={"unit_cost": "50"}))
    assert sum(ok(c.get(f"{A}/analytics"))["purchases_by_month"].values()) == 100


def test_archived_finished_project_stays_finished_and_frees_stock(c):
    mid, pid = make_material(c)["id"], make_project(c)["id"]
    ok(c.patch(f"{A}/projects/{pid}", json={"status": "in_progress"}))
    ok(c.post(f"{A}/projects/{pid}/complete", json={}))
    ok(c.patch(f"{A}/projects/{pid}", json={"status": "archived"}))
    assert ok(c.get(f"{A}/analytics"))["completed_projects"] == 1
    assert ok(c.patch(f"{A}/projects/{pid}", json={"status": "idea"}))["status"] == "completed"
    other = make_project(c)["id"]
    ok(c.post(f"{A}/projects/{other}/reservations", json={"project_id": other, "material_id": mid, "qty": "4", "unit": "m"}))
    ok(c.patch(f"{A}/projects/{other}", json={"status": "archived"}))
    assert ok(c.get(f"{A}/materials/{mid}"))["free_qty"] == 5


def test_foreign_ids_are_refused_everywhere(c):
    other = sign_up("198.51.100.2")
    mid = make_material(other, "Чужая ткань")["id"]
    photo = upload(other)
    pid = make_project(c)["id"]
    col = ok(c.post(f"{A}/collections", json={"name": "Доска"}))["id"]
    for path, body in ((f"projects/{pid}/materials", {"material_id": mid}), ("shopping", {"name": "х", "material_id": mid}),
                       (f"collections/{col}/items", {"kind": "material", "ref_id": mid}),
                       ("projects", {"name": "х", "primary_media_id": photo}), ("patterns", {"name": "х", "pdf_media_id": photo}),
                       ("materials", {"name": "х", "primary_media_id": photo})):
        assert c.post(f"{A}/{path}", json=body).status_code == 404, path
    ok(other.post(f"{A}/auth/delete-account", json={"password": "secret-password"}))


def upload(c, **params):
    buf = io.BytesIO()
    Image.new("RGB", (8, 8)).save(buf, "PNG")
    return ok(c.post(f"{A}/media/upload", params=params, files={"file": ("a.png", buf.getvalue(), "image/png")}))["id"]


def test_purged_project_takes_its_photos(c):
    pid, kept = make_project(c)["id"], make_project(c)["id"]
    upload(c, owner_type="project", owner_id=pid)
    shared = upload(c, owner_type="project", owner_id=pid)
    ok(c.patch(f"{A}/projects/{kept}", json={"primary_media_id": shared}))
    ok(c.patch(f"{A}/projects/{pid}", json={"status": "archived"}))
    ok(c.delete(f"{A}/trash"))
    assert [m["id"] for m in ok(c.get(f"{A}/media"))] == [shared]
    assert c.get(f"{A}/media/{shared}/content").status_code == 200


def test_timer_survives_two_active_rows_and_dates_offline_work(c):
    pid = make_project(c)["id"]
    at = (datetime.now(UTC) - timedelta(days=3)).isoformat()
    s = ok(c.post(f"{A}/work-sessions/start", json={"project_id": pid, "at": at}))
    assert s["created_at"][:10] == at[:10]
    with SessionLocal() as db:
        row = db.query(WorkSession).filter_by(project_id=uuid.UUID(pid)).one()
        db.add(WorkSession(user_id=row.user_id, project_id=row.project_id, status="running", started_at=datetime.now(UTC)))
        db.commit()
    ok(c.get(f"{A}/bootstrap"))
    future = (datetime.now(UTC) + timedelta(days=300)).isoformat()
    ok(c.post(f"{A}/work-sessions/{s['id']}/complete", json={"at": future}))
    ok(c.post(f"{A}/work-sessions/manual", json={"project_id": pid, "duration_seconds": 60}))


def test_backup_does_not_revive_deleted_payment_or_running_timer(c):
    o = ok(c.post(f"{A}/orders", json={"client_name": "Анна", "total_price": "10000", "prepayment": "4000"}))
    pid = make_project(c)["id"]
    s = ok(c.post(f"{A}/work-sessions/start", json={"project_id": pid}))["id"]
    dump = c.get(f"{A}/backup/export").content
    ok(c.delete(f"{A}/orders/{o['id']}/payments/{o['payments'][0]['id']}"))
    ok(c.delete(f"{A}/work-sessions/{s}"))
    ok(c.post(f"{A}/work-sessions/start", json={"project_id": pid}))
    ok(c.post(f"{A}/backup/import", content=dump))
    assert ok(c.get(f"{A}/orders/{o['id']}"))["payments"] == []
    with SessionLocal() as db:
        assert db.query(WorkSession).filter_by(project_id=uuid.UUID(pid), status="running").count() == 1
        assert db.query(OrderPayment).filter_by(order_id=uuid.UUID(o["id"])).count() == 0


def test_backup_with_html_instead_of_photo_is_refused(c):
    upload(c)
    src = zipfile.ZipFile(io.BytesIO(c.get(f"{A}/backup/export").content))
    data = json.loads(src.read("backup.json"))
    data["tables"]["media_assets"][0].update(id="11111111-2222-4333-8444-555555555555", mime="text/html")
    ok(c.post(f"{A}/backup/import", content=json.dumps(data).encode()), 400)


def test_login_by_email_is_not_blocked_by_lookalike_username(c):
    ok(c.patch(f"{A}/settings", json={"email": "victim@example.com"}))
    r = c.post(f"{A}/auth/register", json={"username": "victim@example.com", "password": "another-password"})
    assert r.status_code == 200
    me = ok(c.post(f"{A}/auth/login", json={"username": "victim@example.com", "password": "secret-password"}))
    assert me["username"] != "victim@example.com"


def test_staff_cannot_get_owner_token_or_trash_orders(c):
    login = "помощник-" + datetime.now(UTC).isoformat()
    staff = ok(c.post(f"{A}/staff", json={"username": login, "password": "secret-password"}))["id"]
    o = ok(c.post(f"{A}/orders", json={"client_name": "Анна"}))["id"]
    with SessionLocal() as db:
        db.add(McpToken(user_id=db.query(User).filter_by(username=login).one().id, name="x", token_prefix="x",
                        token_hash=token_hash("staff-token")))
        db.commit()
        assert authenticate_bearer_token(db, "staff-token") is None
    helper = sign_up("198.51.100.3")
    ok(helper.post(f"{A}/auth/login", json={"username": login, "password": "secret-password"}))
    helper.headers["X-CSRF-Token"] = helper.cookies["swatch_csrf"]
    helper.patch(f"{A}/orders/{o}", json={"archived": True})
    assert ok(c.get(f"{A}/orders/{o}"))["archived"] is False
    ok(c.delete(f"{A}/staff/{staff}"))


def test_hourly_rate_can_be_removed_and_timezone_is_checked(c):
    ok(c.patch(f"{A}/settings", json={"hourly_rate": "100"}))
    assert ok(c.patch(f"{A}/settings", json={"hourly_rate": None}))["hourly_rate"] is None
    ok(c.patch(f"{A}/settings", json={"timezone": "Марс/Олимп"}), 400)


def test_csv_text_is_not_a_formula(c):
    ok(c.post(f"{A}/orders", json={"client_name": "=1+1", "contact": "+7 701 000 00 00"}))
    row = list(csv.reader(io.StringIO(c.get(f"{A}/export/orders.csv").content.decode("utf-8-sig")), delimiter=";"))[1]
    assert row[1] == "'=1+1" and row[2] == "+7 701 000 00 00"


def test_category_cannot_become_its_own_child(c):
    a = ok(c.post(f"{A}/categories", json={"name": "Верх"}))["id"]
    b = ok(c.post(f"{A}/categories", json={"name": "Низ", "parent_id": a}))["id"]
    ok(c.patch(f"{A}/categories/{a}", json={"name": "Верх", "parent_id": b}), 400)


def test_project_from_trashed_order_is_free_again(c):
    pid = make_project(c)["id"]
    first = ok(c.post(f"{A}/orders", json={"client_name": "Анна", "project_ids": [pid]}))["id"]
    ok(c.post(f"{A}/orders", json={"client_name": "Вера", "project_ids": [pid]}), 409)
    ok(c.delete(f"{A}/orders/{first}"))
    ok(c.post(f"{A}/orders", json={"client_name": "Вера", "project_ids": [pid]}))


def test_big_picture_is_refused_before_unpacking(c, monkeypatch):
    buf = io.BytesIO()
    Image.new("1", (13000, 13000)).save(buf, "PNG")
    monkeypatch.setattr(Image.Image, "load", lambda self: pytest.fail("распаковали"))
    ok(c.post(f"{A}/media/upload", files={"file": ("b.png", buf.getvalue(), "image/png")}), 400)


def test_bad_body_names_the_problem(auth_client):
    r = auth_client.post("/api/v1/work-sessions/manual", json={"project_id": "x", "duration_seconds": 60,
                                                               "at": "0001-01-01T00:00:00Z"})
    assert r.status_code == 422 and r.json()["error"]["message"] == "Проверьте год в дате"
    r = auth_client.post("/api/v1/materials", json={})
    assert r.status_code == 422 and "name" in r.json()["error"]["message"]
