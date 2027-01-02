"""Лимиты попыток, квота на файлы, удаление аккаунта, безопасный импорт архива."""
import io
import json
import uuid
import zipfile
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import func, select

from app.core import ratelimit
from app.core.config import get_settings
from app.database.models import (
    Base,
    Collection,
    PinterestBoardLink,
    PinterestConnection,
    PinterestSyncedPin,
    User,
)
from app.database.session import SessionLocal
from app.main import app

PASSWORD = "secret-password"


def png() -> bytes:
    buf = io.BytesIO()
    Image.effect_noise((300, 300), 90).convert("RGB").save(buf, "PNG")
    return buf.getvalue()


def sign_up(ip="198.51.100.1") -> TestClient:
    c = TestClient(app, headers={"X-Real-IP": ip})
    r = c.post("/api/v1/auth/register", json={"username": f"u{uuid.uuid4().hex[:12]}", "password": PASSWORD})
    assert r.status_code == 200, r.text
    c.headers["X-CSRF-Token"] = c.cookies["swatch_csrf"]
    return c


def upload(c):
    return c.post("/api/v1/media/upload", files={"file": ("a.png", png(), "image/png")})


def try_login(ip, username, password="wrong-password"):
    return TestClient(app, headers={"X-Real-IP": ip}).post(
        "/api/v1/auth/login", json={"username": username, "password": password}).status_code


def test_login_limit_is_per_address_and_login(auth_client):
    assert [try_login("203.0.113.1", "owner") for _ in range(11)] == [401] * 10 + [429]
    # Регистр и пробелы лимит не обходят
    assert try_login("203.0.113.1", " Owner ") == 429
    # Человек с другого адреса войти может
    assert try_login("203.0.113.2", "owner", PASSWORD) == 200


def test_guessing_many_logins_from_one_address_is_stopped(auth_client):
    codes = [try_login("203.0.113.3", f"nobody{i}") for i in range(50)]
    assert codes == [401] * 50
    assert try_login("203.0.113.3", "somebody") == 429


def test_own_login_does_not_reset_address_counter(auth_client):
    for i in range(50):
        try_login("203.0.113.4", f"nobody{i}")
        if i < 49:
            assert try_login("203.0.113.4", "owner", PASSWORD) == 200
    assert try_login("203.0.113.4", "owner", PASSWORD) == 429


def test_registration_limit_counts_successes(auth_client):
    for _ in range(10):
        sign_up("203.0.113.5")
    r = TestClient(app, headers={"X-Real-IP": "203.0.113.5"}).post(
        "/api/v1/auth/register", json={"username": "one-too-many", "password": PASSWORD})
    assert r.status_code == 429
    sign_up("203.0.113.6")


def test_ipv6_neighbours_share_a_counter_and_old_keys_are_dropped(monkeypatch):
    class Req:
        client = None

        def __init__(self, ip):
            self.headers = {"x-real-ip": ip}

    assert ratelimit.client_ip(Req("2001:db8::1")) == ratelimit.client_ip(Req("2001:db8::2"))
    monkeypatch.setattr(ratelimit, "_MAX_KEYS", 2)
    ratelimit.allow("a", 1, -1)
    ratelimit.allow("b", 1, 60)
    ratelimit.allow("c", 1, 60)
    assert set(ratelimit._hits) == {"b", "c"}


def test_media_quota(auth_client, monkeypatch):
    c = sign_up()
    assert upload(c).status_code == 200
    used = c.get("/api/v1/backup/status").json()["media_used_bytes"]
    assert used > 0
    archive = c.get("/api/v1/backup/export").content
    monkeypatch.setattr(get_settings(), "media_quota_bytes", used)
    # Свой же архив поверх тех же файлов места не добавляет
    assert c.post("/api/v1/backup/import", content=archive).status_code == 200
    other = sign_up()
    monkeypatch.setattr(get_settings(), "media_quota_bytes", used - 1)
    for r in (upload(c), other.post("/api/v1/backup/import", content=archive)):
        assert (r.status_code, r.json()["error"]["code"]) == (413, "media_quota")
    assert other.get("/api/v1/backup/status").json()["media_used_bytes"] == 0


def test_imported_file_names_cannot_leave_own_folder(auth_client, tmp_path):
    victim = tmp_path / "victim.webp"
    victim.write_bytes(b"data")
    c = sign_up()
    asset_id = str(uuid.uuid4())
    row = {"id": asset_id, "filename": str(victim), "thumb_filename": "../../" + victim.name, "kind": "image",
           "mime": "image/webp", "archived": True}
    r = c.post("/api/v1/backup/import", content=json.dumps(
        {"format": "swatch-backup-v1", "tables": {"media_assets": [row]}}))
    assert r.status_code == 200, r.text
    exported = zipfile.ZipFile(io.BytesIO(c.get("/api/v1/backup/export").content))
    saved = json.loads(exported.read("backup.json"))["tables"]["media_assets"][0]
    assert "/" not in saved["filename"] + saved["thumb_filename"]
    c.delete("/api/v1/trash")
    assert victim.exists()


def rows_of(ids) -> dict:
    with SessionLocal() as db:
        out = {t.name: db.execute(select(func.count()).select_from(t).where(t.c.user_id.in_(ids))).scalar_one()
               for t in Base.metadata.sorted_tables if "user_id" in t.c}
        out["users"] = db.execute(select(func.count()).select_from(User).where(User.id.in_(ids))).scalar_one()
    return {k: v for k, v in out.items() if v}


def test_delete_account_removes_everything_and_only_own(auth_client):
    c, neighbour = sign_up(), sign_up()
    for x in (c, neighbour):
        assert x.post("/api/v1/onboarding/demo", json={}).status_code == 200
        assert upload(x).status_code == 200
    parent = c.post("/api/v1/categories", json={"name": "Родитель"}).json()
    assert c.post("/api/v1/categories", json={"name": "Дочерняя", "parent_id": parent["id"]}).status_code == 200
    staff_login = f"s{uuid.uuid4().hex[:10]}"
    staff = c.post("/api/v1/staff", json={"username": staff_login, "password": PASSWORD, "display_name": "А"}).json()
    helper = TestClient(app)
    assert helper.post("/api/v1/auth/login", json={"username": staff_login, "password": PASSWORD}).status_code == 200
    helper.headers["X-CSRF-Token"] = helper.cookies["swatch_csrf"]
    token = c.post("/api/v1/mcp/tokens", json={"name": "t"}).json()["token"]
    me, other = c.get("/api/v1/auth/me").json()["id"], neighbour.get("/api/v1/auth/me").json()["id"]
    ids, folder = [uuid.UUID(me), uuid.UUID(staff["id"])], get_settings().media_dir / me
    before = rows_of([uuid.UUID(other)])

    url, body = "/api/v1/auth/delete-account", {"password": PASSWORD}
    assert c.post(url, json={"password": "wrong-password"}).status_code == 401
    assert helper.post(url, json=body).status_code == 403
    assert TestClient(app).post(url, json=body, headers={"Authorization": f"Bearer {token}"}).status_code == 403
    assert rows_of(ids)["users"] == 2 and folder.exists()

    assert c.post(url, json=body).status_code == 200
    assert rows_of(ids) == {}
    assert not folder.exists()
    assert helper.get("/api/v1/auth/me").status_code == 401
    assert c.get("/api/v1/auth/me").status_code == 401
    assert rows_of([uuid.UUID(other)]) == before
    assert (get_settings().media_dir / other).exists()


@pytest.mark.parametrize("path", ["change-password", "delete-account"])
def test_password_guessing_inside_a_session_is_limited(auth_client, path):
    c = sign_up()
    body = {"password": "nope", "current_password": "nope", "new_password": PASSWORD}
    assert [c.post(f"/api/v1/auth/{path}", json=body).status_code for _ in range(11)] == [401] * 10 + [429]


def send_chunks(c, data, size=50_000):
    for offset in range(0, len(data), size):
        r = c.put(f"/api/v1/backup/import/chunk?offset={offset}", content=data[offset:offset + size])
        assert r.status_code == 200, r.text


def test_backup_import_in_chunks(auth_client, monkeypatch):
    source, target = sign_up(), sign_up()
    asset = upload(source).json()
    archive = source.get("/api/v1/backup/export").content
    url = "/api/v1/backup/import"
    source.post("/api/v1/auth/delete-account", json={"password": PASSWORD})

    assert target.post(url).status_code == 409  # ничего не загружено
    assert target.put(f"{url}/chunk?offset=10", content=b"x").status_code == 409  # дырка в файле
    target.put(f"{url}/chunk?offset=0", content=b"garbage" * 99_999)  # прошлая брошенная загрузка длиннее новой
    send_chunks(target, archive)
    last = (len(archive) - 1) // 50_000 * 50_000
    target.put(f"{url}/chunk?offset={last}", content=archive[last:])  # повтор куска после обрыва
    r = target.post(url)
    assert r.status_code == 200, r.text
    assert r.json()["imported"]["media_assets"] == 1
    assert target.get(f"/api/v1/media/{asset['id']}/content").status_code == 200
    assert target.post(url).status_code == 409  # временный файл убран

    # Обрезанный архив не оставляет ни записей, ни файла
    fresh = sign_up()
    send_chunks(fresh, archive[:-100])
    assert fresh.post(url).status_code == 400
    monkeypatch.setattr(get_settings(), "media_quota_bytes", -50 * 1024 * 1024)
    assert fresh.put(f"{url}/chunk?offset=0", content=b"x").status_code == 413


def test_damaged_photo_in_backup_rolls_everything_back(auth_client):
    c = sign_up()
    buf = io.BytesIO()
    row = {"id": str(uuid.uuid4()), "name": "Не должна появиться"}
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("backup.json", json.dumps({"format": "swatch-backup-v1", "tables": {"clients": [row]}}))
        z.writestr("media/a.webp", b"PHOTOBYTES")
    r = c.post("/api/v1/backup/import", content=buf.getvalue().replace(b"PHOTOBYTES", b"photobytes"))
    assert r.status_code == 400
    assert c.get("/api/v1/clients").json() == []
    assert c.get("/api/v1/backup/status").json()["media_used_bytes"] == 0


def test_backup_moves_workshop_to_a_new_account(auth_client):
    """Главный случай: скачали копию, удалили аккаунт, завели новый и подняли всё обратно."""
    old, new = sign_up(), sign_up()
    old.post("/api/v1/onboarding/demo", json={})
    new.patch("/api/v1/settings", json={"onboarding_done": True})
    old.patch("/api/v1/settings", json={"currency": "EUR"})
    top = old.post("/api/v1/categories", json={"name": "Своя"}).json()
    sub = old.post("/api/v1/categories", json={"name": "Вложенная", "parent_id": top["id"]}).json()
    old.post("/api/v1/categories", json={"name": "Третья", "parent_id": sub["id"]})
    fabrics = next(c for c in old.get("/api/v1/categories").json() if c["name"] == "Ткани")
    mat = old.post("/api/v1/materials", json={"name": "Лён", "category_id": fabrics["id"]}).json()
    archive = old.get("/api/v1/backup/export").content

    r = new.post("/api/v1/backup/import", content=archive)
    assert (r.status_code, r.json()["error"]["code"]) == (409, "backup_in_use")
    assert old.post("/api/v1/auth/delete-account", json={"password": PASSWORD}).status_code == 200

    # Дети раньше родителей: порядок строк в копии не гарантирован
    src, buf = zipfile.ZipFile(io.BytesIO(archive)), io.BytesIO()
    data = json.loads(src.read("backup.json"))
    data["tables"]["categories"].reverse()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("backup.json", json.dumps(data))
        for n in src.namelist():
            if n.startswith("media/"):
                z.writestr(n, src.read(n))
    for _ in range(2):  # повторный импорт ничего не задваивает
        r = new.post("/api/v1/backup/import", content=buf.getvalue())
        assert r.status_code == 200, r.text
        settings = new.get("/api/v1/auth/me").json()["settings"]
        assert (settings["currency"], settings["onboarding_done"]) == ("EUR", True)
        cats = json.loads(zipfile.ZipFile(io.BytesIO(new.get("/api/v1/backup/export").content)).read("backup.json"))["tables"]
        assert sorted(c["name"] for c in cats["categories"]) == sorted(c["name"] for c in data["tables"]["categories"])
        for name in ("work_stages", "storage_locations", "materials", "projects", "media_assets", "stock_movements"):
            assert len(cats[name]) == len(data["tables"][name]), name
    twin = next(c for c in new.get("/api/v1/categories").json() if c["name"] == "Ткани")
    assert new.get(f"/api/v1/materials/{mat['id']}").json()["category_id"] == twin["id"]


def test_broken_rows_are_a_clear_error(auth_client):
    c = sign_up()
    for row in ({"id": str(uuid.uuid4()), "name": None}, {"id": "мусор"}, {"id": str(uuid.uuid4()), "created_at": 5}):
        r = c.post("/api/v1/backup/import", content=json.dumps({"format": "swatch-backup-v1", "tables": {"clients": [row]}}))
        assert (r.status_code, r.json()["error"]["code"]) == (400, "invalid_backup"), r.text


def test_backup_carries_staff_and_boards_but_no_secrets(auth_client):
    old = sign_up()
    login, taken = f"h{uuid.uuid4().hex[:8]}", f"t{uuid.uuid4().hex[:8]}"
    for name in (login, taken):
        assert old.post("/api/v1/staff", json={"username": name, "password": PASSWORD, "display_name": "Аня"}).status_code == 200
    token = old.post("/api/v1/mcp/tokens", json={"name": "Claude дома"}).json()["token"]
    uid = uuid.UUID(old.get("/api/v1/auth/me").json()["id"])
    with SessionLocal() as db:
        col = Collection(user_id=uid, name="Доска")
        db.add(col)
        db.flush()
        link = PinterestBoardLink(user_id=uid, board_id="public:a/b", board_name="b", auto_sync=False, collection_id=col.id,
                                  board_url="https://www.pinterest.com/a/b/")
        evil = PinterestBoardLink(user_id=uid, board_id="public:x", board_name="x", auto_sync=False, collection_id=col.id,
                                  board_url="http://pinterest.internal.example/")
        db.add_all([link, evil])
        db.flush()
        db.add(PinterestSyncedPin(user_id=uid, link_id=link.id, pin_id="1"))
        db.add(PinterestConnection(user_id=uid, access_token="PIN-SECRET", refresh_token="PIN-SECRET",
                                   token_expires_at=datetime.now(UTC)))
        db.commit()
    archive = old.get("/api/v1/backup/export").content
    text = zipfile.ZipFile(io.BytesIO(archive)).read("backup.json").decode()
    assert not [x for x in ("PIN-SECRET", token, token[:12], "argon2", "token_hash", "password_hash") if x in text]
    assert old.post("/api/v1/auth/delete-account", json={"password": PASSWORD}).status_code == 200

    new, stranger = sign_up(), sign_up()
    stranger.post("/api/v1/staff", json={"username": taken, "password": PASSWORD, "display_name": "Чужой"})
    r = new.post("/api/v1/backup/import", content=archive)
    assert r.status_code == 200, r.text
    assert r.json()["todo"] == {"staff": [login], "staff_taken": [taken], "mcp": ["Claude дома"], "pinterest": True}
    helper = new.get("/api/v1/staff").json()[0]
    assert helper["needs_password"]
    for guess in ("", PASSWORD):
        assert try_login("198.51.100.9", login, guess) == 401
    new.patch(f"/api/v1/staff/{helper['id']}", json={"password": "another-password"})
    assert try_login("198.51.100.9", login, "another-password") == 200
    with SessionLocal() as db:
        me = uuid.UUID(new.get("/api/v1/auth/me").json()["id"])
        links = {x.board_id: x.board_url for x in db.execute(
            select(PinterestBoardLink).where(PinterestBoardLink.user_id == me)).scalars()}
        assert links == {"public:a/b": "https://www.pinterest.com/a/b/", "public:x": ""}
        assert db.execute(select(func.count()).select_from(PinterestSyncedPin).where(
            PinterestSyncedPin.user_id == me)).scalar_one() == 1
    # Повтор: помощник уже есть, второй раз его не заводим
    assert new.post("/api/v1/backup/import", content=archive).json()["todo"]["staff"] == []
    # База у тестов общая: оставленные доски подхватил бы фоновый поток из другого теста
    assert new.post("/api/v1/auth/delete-account", json={"password": PASSWORD}).status_code == 200


def test_import_progress_survives_a_closed_tab(auth_client):
    c = sign_up()
    archive = c.get("/api/v1/backup/export").content
    url, key = "/api/v1/backup/import", "ab" * 32
    assert c.get(f"{url}/chunk?key={key}").json() == {"size": 0}
    assert c.put(f"{url}/chunk?key={key}&offset=0", content=archive[:500]).json() == {"size": 500}
    assert c.get("/api/v1/backup/status").json()["import_pending"]
    assert c.get(f"{url}/chunk?key={key}").json() == {"size": 500}
    assert sign_up().get(f"{url}/chunk?key={key}").json() == {"size": 0}  # чужую загрузку не видно
    assert c.get(f"{url}/chunk?key=../../etc").status_code == 422
    c.put(f"{url}/chunk?key={key}&offset=500", content=archive[500:])
    assert c.post(f"{url}?key={key}").status_code == 200
    assert not c.get("/api/v1/backup/status").json()["import_pending"]
