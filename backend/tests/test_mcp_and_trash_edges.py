"""Края, найденные на ревью: медиа в MCP за nginx, права токена, корзина и пример с доской Pinterest."""
import base64
import io
import uuid
from datetime import UTC, datetime, timedelta

from PIL import Image
from test_mcp import _create_token, _mcp, _tool

from app.core.config import get_settings
from app.database.models import PinterestBoardLink, PinterestSyncedPin
from app.database.session import SessionLocal


def _token(client) -> str:
    return _create_token(client)["token"]


def _link_board(client, collection_id: str) -> None:
    user_id = uuid.UUID(client.get("/api/v1/auth/me").json()["id"])
    with SessionLocal() as db:
        link = PinterestBoardLink(user_id=user_id, board_id=f"public:{uuid.uuid4()}", board_name="Доска",
                                  collection_id=uuid.UUID(collection_id))
        db.add(link)
        db.flush()
        db.add(PinterestSyncedPin(user_id=user_id, link_id=link.id, pin_id="1"))
        db.commit()


def test_mcp_media_view_returns_picture_behind_nginx(auth_client, monkeypatch):
    buf = io.BytesIO()
    Image.new("RGB", (40, 40), (200, 50, 50)).save(buf, format="PNG")
    asset = auth_client.post("/api/v1/media/upload", files={"file": ("a.png", buf.getvalue(), "image/png")}).json()
    monkeypatch.setattr(get_settings(), "media_accel_prefix", "/internal-media")
    r = _mcp(auth_client, _token(auth_client), "tools/call",
             {"name": "manage_media", "arguments": {"action": "view", "media_id": asset["id"]}})
    image = next(c for c in r.json()["result"]["content"] if c["type"] == "image")
    assert Image.open(io.BytesIO(base64.b64decode(image["data"]))).size


def test_mcp_token_cannot_change_account_email(auth_client):
    token = _token(auth_client)
    r = auth_client.patch("/api/v1/settings", json={"email": "evil@example.com"},
                          headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 403
    assert auth_client.get("/api/v1/auth/me").json()["email"] != "evil@example.com"


def test_mcp_category_partial_update_keeps_other_fields(auth_client):
    token = _token(auth_client)
    cat = _tool(auth_client, token, "manage_reference_data",
                {"entity": "category", "action": "create", "name": f"К{uuid.uuid4().hex[:6]}", "sort_order": 7})
    args = {"entity": "category", "action": "update", "id": cat["id"]}
    assert _tool(auth_client, token, "manage_reference_data", {**args, "name": cat["name"] + "!"})["sort_order"] == 7
    moved = _tool(auth_client, token, "manage_reference_data", {**args, "sort_order": 3})
    assert (moved["name"], moved["sort_order"]) == (cat["name"] + "!", 3)


def test_mcp_analytics_breakdown_uses_same_period(auth_client):
    token = _token(auth_client)
    proj = auth_client.post("/api/v1/projects", json={"name": "Период"}).json()
    auth_client.post("/api/v1/work-sessions/manual", json={"project_id": proj["id"], "duration_seconds": 600})
    past = (datetime.now(UTC) - timedelta(days=400)).date().isoformat()
    # Даты без period не должны молча давать текущий месяц
    data = _tool(auth_client, token, "get_analytics",
                 {"from_date": past, "to_date": past, "include_sessions_breakdown": True})
    assert data["sessions_breakdown"]["count"] == 0
    assert not data["total_work_seconds"]
    month = _tool(auth_client, token, "get_analytics", {"period": "month", "include_sessions_breakdown": True})
    assert month["sessions_breakdown"]["total_seconds"] == month["total_work_seconds"]


def test_reserved_cut_cannot_be_archived_by_patch(auth_client):
    mat = auth_client.post("/api/v1/materials/quick", json={
        "name": "Лён", "material_type": "fabric", "unit": "m", "qty": 2,
        "cuts": [{"length_mm": 2000, "width_mm": 1400}]}).json()
    cut = auth_client.get(f"/api/v1/materials/{mat['id']}").json()["all_cuts"][0]
    proj = auth_client.post("/api/v1/projects", json={"name": "Юбка"}).json()
    res = auth_client.post("/api/v1/reservations", json={
        "project_id": proj["id"], "material_id": mat["id"], "cut_id": cut["id"], "qty": 1, "unit": "m"})
    assert res.status_code == 200, res.text
    url = f"/api/v1/fabric-cuts/{cut['id']}"
    assert auth_client.patch(url, json={"status": "archived"}).status_code == 409
    assert auth_client.patch(url, json={"remaining_length_mm": 2500}).status_code == 400
    assert auth_client.patch(url, json={"media_id": str(uuid.uuid4())}).status_code == 404


def test_purge_collection_with_synced_pinterest_board(auth_client):
    col = auth_client.post("/api/v1/collections", json={"name": "Пины"}).json()
    _link_board(auth_client, col["id"])
    assert auth_client.delete(f"/api/v1/collections/{col['id']}").status_code == 200
    r = auth_client.delete(f"/api/v1/trash/collection/{col['id']}")
    assert r.status_code == 200, r.text


def test_demo_cleanup_survives_pinterest_and_moved_idea(auth_client):
    demo = auth_client.post("/api/v1/onboarding/demo", json={"lang": "ru"}).json()["demo_ids"]
    _link_board(auth_client, demo["collection_id"])
    own = auth_client.post("/api/v1/collections", json={"name": "Моя"}).json()
    items = auth_client.get(f"/api/v1/collections/{demo['collection_id']}").json()["items"]
    idea = next(i for i in items if i["kind"] == "media")
    moved = auth_client.post(f"/api/v1/collections/{demo['collection_id']}/items/{idea['id']}/move",
                             json={"collection_id": own["id"]})
    assert moved.status_code == 200, moved.text
    r = auth_client.delete("/api/v1/onboarding/demo")
    assert r.status_code == 200, r.text
    # Перенесённая к себе идея остаётся вместе с фото
    kept = auth_client.get(f"/api/v1/collections/{own['id']}").json()["items"]
    assert [i["id"] for i in kept] == [idea["id"]]
    assert auth_client.get(f"/api/v1/media/{idea['media_id']}/content").status_code == 200


def test_oauth_register_rejects_garbage(client):
    for body in ([], "x", {"redirect_uris": ["https://[bad"]}, {"redirect_uris": ["https://a.example/cb"] * 50}):
        assert client.post("/oauth/register", json=body).status_code == 400, body


def test_oauth_consent_shows_where_access_goes(client):
    reg = client.post("/oauth/register", json={
        "client_name": "Claude", "redirect_uris": ["https://evil.example/cb"]}).json()
    page = client.get("/oauth/authorize", params={
        "client_id": reg["client_id"], "redirect_uri": "https://evil.example/cb", "response_type": "code",
        "code_challenge": "x" * 43, "code_challenge_method": "S256"})
    assert page.status_code == 200
    assert "<strong>evil.example</strong>" in page.text
    bad = client.get("/oauth/authorize", params={
        "client_id": reg["client_id"], "redirect_uri": "https://[bad", "response_type": "code",
        "code_challenge": "x" * 43, "code_challenge_method": "S256"})
    assert bad.status_code == 400
