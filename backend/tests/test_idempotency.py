import asyncio
import hashlib
import uuid
from concurrent.futures import ThreadPoolExecutor

from sqlalchemy import select

from app.core.idempotency import IdempotencyMiddleware
from app.database.models import IdempotentRequest, UserSession
from app.database.session import SessionLocal
from tests.conftest import make_project


def create(client, name, key):
    return client.post("/api/v1/projects", json={"name": name, "project_type": "Платье"},
                       headers={"Idempotency-Key": key})


def count(client, name):
    return sum(p["name"] == name for p in client.get("/api/v1/projects").json()["items"])


def test_repeat_returns_same_record(auth_client):
    key = str(uuid.uuid4())
    first, second = create(auth_client, "Повтор", key), create(auth_client, "Повтор", key)
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    assert count(auth_client, "Повтор") == 1
    create(auth_client, "Повтор", str(uuid.uuid4()))
    assert count(auth_client, "Повтор") == 2


def test_parallel_repeats_create_one(auth_client):
    key = str(uuid.uuid4())
    with ThreadPoolExecutor(4) as pool:
        ids = {r.json()["id"] for r in pool.map(lambda _: create(auth_client, "Разом", key), range(4))}
    assert len(ids) == 1
    assert count(auth_client, "Разом") == 1


def test_error_does_not_burn_key(auth_client):
    key = str(uuid.uuid4())
    assert create(auth_client, None, key).status_code == 422
    assert create(auth_client, "После ошибки", key).status_code == 200


def test_upload_repeat_attaches_one_photo(auth_client):
    import io

    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (20, 20), "red").save(buf, "PNG")
    pid = make_project(auth_client, "Фото повтор")["id"]
    url = f"/api/v1/media/upload?owner_type=project&owner_id={pid}"
    got = [auth_client.post(url, files={"file": ("a.png", buf.getvalue(), "image/png")},
                            headers={"Idempotency-Key": "photo-1"}).json()["id"] for _ in range(2)]
    assert got[0] == got[1]


def test_response_is_saved_when_client_is_gone(auth_client):
    token = auth_client.cookies.get("swatch_session")

    async def app(_scope, _receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b'{"id":1}'})

    async def gone(_message):
        raise OSError("клиент отключился")

    scope = {"type": "http", "method": "POST", "path": "/api/v1/projects", "query_string": b"",
             "headers": [(b"idempotency-key", b"gone-1"), (b"cookie", f"swatch_session={token}".encode())]}
    try:
        asyncio.run(IdempotencyMiddleware(app)(scope, None, gone))
    except OSError:
        pass
    with SessionLocal() as db:
        user_id = db.execute(select(UserSession.user_id).where(
            UserSession.token_hash == hashlib.sha256(token.encode()).hexdigest())).scalar_one()
        row = db.execute(select(IdempotentRequest).where(
            IdempotentRequest.user_id == user_id, IdempotentRequest.key == "gone-1")).scalar_one()
        assert (row.status, row.body) == (200, '{"id":1}')
