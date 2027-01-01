"""Comprehensive tests for Swatch MCP server, OAuth 2.1 + PKCE + DCR, personal tokens, and all tool domains."""

import base64
import hashlib
import io
import json
import re
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlparse

from fastapi.testclient import TestClient
from PIL import Image

from app.api.routes import ORDER_STATUSES as ROUTE_ORDER_STATUSES
from app.api.routes import TRASH_MODELS
from app.mcp.tools_catalog import (
    MATERIAL_SORTS,
    MATERIAL_TYPES,
    ORDER_STATUSES,
    TRASH_KINDS,
    UNITS,
)


def _csrf(client: TestClient) -> dict[str, str]:
    return {"x-csrf-token": client.cookies.get("swatch_csrf", "")}


def _new_user_client(app, username: str, password: str = "secret-12345") -> TestClient:
    c = TestClient(app)
    r = c.post("/api/v1/auth/register", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return c


def _create_token(client: TestClient, name: str = "Claude Code") -> dict:
    r = client.post("/api/v1/mcp/tokens", json={"name": name}, headers=_csrf(client))
    assert r.status_code == 200, r.text
    return r.json()


def _mcp(client: TestClient, token: str, method: str, params: dict | None = None, msg_id: int = 1):
    payload: dict = {"jsonrpc": "2.0", "id": msg_id, "method": method}
    if params is not None:
        payload["params"] = params
    return client.post("/mcp", json=payload, headers={"Authorization": f"Bearer {token}"})


def _tool(client: TestClient, token: str, name: str, args: dict | None = None, *, expect_error: bool = False):
    r = _mcp(client, token, "tools/call", {"name": name, "arguments": args or {}})
    assert r.status_code == 200, r.text
    res = r.json()["result"]
    assert res["isError"] is expect_error, f"tool {name} returned: {res}"
    content = res["content"]
    if len(content) == 1 and content[0]["type"] == "text":
        txt = content[0]["text"]
        try:
            return json.loads(txt)
        except Exception:
            return txt
    return content


def _pkce_pair() -> tuple[str, str]:
    verifier = "v" * 48
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode("ascii")
    return verifier, challenge


def test_mcp_auth_and_discovery(client: TestClient):
    _new_user_client(client.app, "mcp_disc_user")

    # Unauthenticated /mcp -> 401 with RFC 9728 WWW-Authenticate
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"})
    assert r.status_code == 401
    www = r.headers.get("www-authenticate", "")
    assert "Bearer" in www
    assert "/.well-known/oauth-protected-resource" in www

    # GET /mcp unauthenticated -> 401 with RFC 9728 WWW-Authenticate; DELETE /mcp -> 204
    g_unauth = client.get("/mcp")
    assert g_unauth.status_code == 401
    assert "Bearer" in g_unauth.headers.get("www-authenticate", "")
    assert "/.well-known/oauth-protected-resource" in g_unauth.headers.get("www-authenticate", "")
    assert client.delete("/mcp").status_code == 204

    # Authenticated GET /mcp -> 405 with Allow header
    auth_u = _new_user_client(client.app, "mcp_get_user")
    tok = _create_token(auth_u)["token"]
    g_auth = client.get("/mcp", headers={"Authorization": f"Bearer {tok}"})
    assert g_auth.status_code == 405
    assert "POST" in g_auth.headers.get("allow", "")

    # Invalid Bearer on GET /mcp -> 401
    assert client.get("/mcp", headers={"Authorization": "Bearer invalid_tok"}).status_code == 401

    # Discovery metadata (incl. OIDC fallback & CORS Max-Age)
    for path in ("/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"):
        pr = client.get(path)
        assert pr.status_code == 200
        assert pr.headers.get("access-control-max-age") == "600"
        body = pr.json()
        assert body["resource"].endswith("/mcp")
        assert body["authorization_servers"]
    for path in ("/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"):
        as_meta = client.get(path)
        assert as_meta.status_code == 200
        assert as_meta.headers.get("access-control-max-age") == "600"
        meta = as_meta.json()
        assert meta["code_challenge_methods_supported"] == ["S256"]
        assert meta["registration_endpoint"].endswith("/oauth/register")
        assert meta["authorization_endpoint"].endswith("/oauth/authorize")
        assert meta["token_endpoint"].endswith("/oauth/token")
        assert meta["revocation_endpoint"].endswith("/oauth/revoke")


def test_oauth_full_pkce_flow_and_revocation(client: TestClient):
    user_c = _new_user_client(client.app, "alina_mcp", "sewing-2027")

    # Reject invalid redirect_uri
    bad = client.post("/oauth/register", json={"redirect_uris": ["http://evil.example/cb"]})
    assert bad.status_code == 400
    assert bad.json()["error"] == "invalid_redirect_uri"

    # Valid DCR with loopback + https URIs
    reg = client.post("/oauth/register", json={
        "client_name": "Claude",
        "redirect_uris": ["http://127.0.0.1/callback", "https://claude.ai/api/mcp/auth_callback"],
    })
    assert reg.status_code == 201, reg.text
    client_id = reg.json()["client_id"]
    verifier, challenge = _pkce_pair()
    anon = TestClient(client.app)
    cb_with_port = "http://127.0.0.1:54321/callback"

    # RFC 8707 resource mismatch rejected with 400 invalid_target
    bad_res = anon.get("/oauth/authorize", params={
        "client_id": client_id,
        "redirect_uri": cb_with_port,
        "response_type": "code",
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "resource": "https://evil.example/mcp",
    })
    assert bad_res.status_code == 400
    assert bad_res.json()["error"] == "invalid_target"

    # Use a fresh client (no session cookie) to test password login consent + loopback port-agnostic match
    g = anon.get("/oauth/authorize", params={
        "client_id": client_id,
        "redirect_uri": cb_with_port,
        "response_type": "code",
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "state": "xyz123",
    })
    assert g.status_code == 200
    assert "Claude" in g.text
    m = re.search(r'name="csrf_token" value="([^"]+)"', g.text)
    assert m
    form_csrf = m.group(1)

    # Deny redirects with error=access_denied
    deny = anon.post("/oauth/authorize", data={
        "csrf_token": form_csrf,
        "client_id": client_id,
        "redirect_uri": cb_with_port,
        "state": "xyz123",
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "scope": "swatch:all",
        "decision": "deny",
    }, follow_redirects=False)
    assert deny.status_code == 302
    deny_q = parse_qs(urlparse(deny.headers["location"]).query)
    assert deny_q["error"] == ["access_denied"]
    assert deny_q["state"] == ["xyz123"]

    # Bad password rejected cleanly
    bad_pw = anon.post("/oauth/authorize", data={
        "csrf_token": form_csrf,
        "client_id": client_id,
        "redirect_uri": cb_with_port,
        "state": "xyz123",
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "scope": "swatch:all",
        "decision": "allow",
        "username": "alina_mcp",
        "password": "wrong",
    }, follow_redirects=False)
    assert bad_pw.status_code == 401

    # Valid cookie approval on already-logged-in client
    g2 = user_c.get("/oauth/authorize", params={
        "client_id": client_id,
        "redirect_uri": "https://claude.ai/api/mcp/auth_callback",
        "response_type": "code",
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "state": "st42",
    })
    assert g2.status_code == 200
    assert "alina_mcp" in g2.text
    form_csrf2 = re.search(r'name="csrf_token" value="([^"]+)"', g2.text).group(1)
    ok = user_c.post("/oauth/authorize", data={
        "csrf_token": form_csrf2,
        "client_id": client_id,
        "redirect_uri": "https://claude.ai/api/mcp/auth_callback",
        "state": "st42",
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "scope": "swatch:all",
        "decision": "allow",
    }, follow_redirects=False)
    assert ok.status_code == 302
    q = parse_qs(urlparse(ok.headers["location"]).query)
    code = q["code"][0]
    assert q["state"] == ["st42"]
    assert "iss" in q

    # Bad PKCE verifier rejected
    bad_tok = anon.post("/oauth/token", data={
        "grant_type": "authorization_code",
        "client_id": client_id,
        "redirect_uri": "https://claude.ai/api/mcp/auth_callback",
        "code": code,
        "code_verifier": "wrong" * 10,
    })
    assert bad_tok.status_code == 400

    # Valid exchange succeeds
    tok = anon.post("/oauth/token", data={
        "grant_type": "authorization_code",
        "client_id": client_id,
        "redirect_uri": "https://claude.ai/api/mcp/auth_callback",
        "code": code,
        "code_verifier": verifier,
    })
    assert tok.status_code == 200, tok.text
    pair = tok.json()
    access = pair["access_token"]
    refresh = pair["refresh_token"]
    assert access.startswith("swo_") and refresh.startswith("swr_")
    assert pair["token_type"] == "Bearer"

    # Code replay rejected
    replay = anon.post("/oauth/token", data={
        "grant_type": "authorization_code",
        "client_id": client_id,
        "redirect_uri": "https://claude.ai/api/mcp/auth_callback",
        "code": code,
        "code_verifier": verifier,
    })
    assert replay.status_code == 400

    # Access token works on /mcp
    assert _mcp(anon, access, "ping").status_code == 200

    # Refresh rotates tokens and invalidates old access token
    ref = anon.post("/oauth/token", data={
        "grant_type": "refresh_token",
        "client_id": client_id,
        "refresh_token": refresh,
    })
    assert ref.status_code == 200, ref.text
    new_access = ref.json()["access_token"]
    assert new_access != access
    assert _mcp(anon, access, "ping").status_code == 401
    assert _mcp(anon, new_access, "ping").status_code == 200

    # Revoke invalidates new access token
    rev = anon.post("/oauth/revoke", data={"token": new_access})
    assert rev.status_code == 200
    assert _mcp(anon, new_access, "ping").status_code == 401


def test_personal_token_security_isolation_and_protocol(client: TestClient):
    alice = _new_user_client(client.app, "alice_mcp", "alice-pass-1")
    created = _create_token(alice, "My Claude")
    tok = created["token"]
    assert tok.startswith("swt_")

    # Plaintext is NOT returned on list
    listed = alice.get("/api/v1/mcp/tokens").json()
    assert len(listed) == 1
    assert "token" not in listed[0]
    assert listed[0]["token_prefix"] == tok[:12]

    # Bogus Bearer header MUST fail 401 even when cookie session is valid (no CSRF bypass!)
    bogus = alice.post("/api/v1/materials", json={"name": "Nope"}, headers={"Authorization": "Bearer bogus"})
    assert bogus.status_code == 401

    # Bearer token CANNOT manage tokens or change password
    anon = TestClient(client.app)
    assert anon.get("/api/v1/mcp/tokens", headers={"Authorization": f"Bearer {tok}"}).status_code == 403
    assert anon.post("/api/v1/mcp/tokens", json={"name": "X"}, headers={"Authorization": f"Bearer {tok}"}).status_code == 403
    assert anon.post(
        "/api/v1/auth/change-password",
        json={"current_password": "alice-pass-1", "new_password": "new-password-9"},
        headers={"Authorization": f"Bearer {tok}"},
    ).status_code == 403

    # Multi-user isolation: second user cannot see or revoke alice's token
    bob = _new_user_client(client.app, "bob_mcp", "bob-pass-123")
    assert bob.get("/api/v1/mcp/tokens").json() == []
    assert bob.delete(f"/api/v1/mcp/tokens/{created['id']}", headers=_csrf(bob)).status_code == 404

    # Protocol checks: initialize, notification, ping, tools/list, resources/list+read, prompts/list+get, batch
    init = _mcp(anon, tok, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
    assert init.status_code == 200
    assert init.json()["result"]["protocolVersion"] == "2025-06-18"
    assert init.json()["result"]["serverInfo"]["name"] == "swatch-mcp"

    notif = anon.post("/mcp", json={"jsonrpc": "2.0", "method": "notifications/initialized"}, headers={"Authorization": f"Bearer {tok}"})
    assert notif.status_code == 202

    tools = _mcp(anon, tok, "tools/list").json()["result"]["tools"]
    assert len(tools) == 41

    resources = _mcp(anon, tok, "resources/list").json()["result"]["resources"]
    assert len(resources) == 4
    for res in resources:
        rr = _mcp(anon, tok, "resources/read", {"uri": res["uri"]})
        assert rr.status_code == 200, f"resource {res['uri']}: {rr.text}"
        assert rr.json()["result"]["contents"][0]["mimeType"] == "application/json"

    prompts = _mcp(anon, tok, "prompts/list").json()["result"]["prompts"]
    assert len(prompts) == 3
    for pr in prompts:
        gp = _mcp(anon, tok, "prompts/get", {"name": pr["name"], "arguments": {}})
        assert gp.status_code == 200
        assert gp.json()["result"]["messages"]

    batch = anon.post("/mcp", json=[
        {"jsonrpc": "2.0", "id": 10, "method": "ping"},
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "id": 11, "method": "tools/list"},
    ], headers={"Authorization": f"Bearer {tok}"})
    assert batch.status_code == 200
    assert len(batch.json()) == 2

    # Revoke stops access
    rev = alice.delete(f"/api/v1/mcp/tokens/{created['id']}", headers=_csrf(alice))
    assert rev.status_code == 200
    assert _mcp(anon, tok, "ping").status_code == 401


def test_mcp_all_domains_end_to_end(client: TestClient):
    master = _new_user_client(client.app, "master_mcp", "atelier-2026")
    tok = _create_token(master)["token"]
    anon = TestClient(client.app)

    # Settings + overview + reference
    _tool(anon, tok, "update_settings", {"currency": "KZT", "hourly_rate": 3500})
    st = _tool(anon, tok, "get_settings")
    assert float(st["me"]["settings"]["hourly_rate"]) == 3500.0
    ov = _tool(anon, tok, "get_overview")
    assert ov["active_timer"] is None
    refs = _tool(anon, tok, "list_reference_data")
    assert "categories" in refs and "work_stages" in refs
    cat = _tool(anon, tok, "manage_reference_data", {"entity": "category", "action": "create", "name": "Шёлк"})
    stage = _tool(anon, tok, "manage_reference_data", {"entity": "work_stage", "action": "create", "name": "Примерка"})
    _tool(anon, tok, "manage_reference_data", {"entity": "category", "action": "update", "id": cat["id"], "name": "Натуральный шёлк"})

    # Material quick create + partial update preserves composition/supplier + stock batch/cut/split/adjust
    mat = _tool(anon, tok, "create_material", {
        "name": "Лён шалфейный",
        "material_type": "fabric",
        "unit": "m",
        "qty": 5,
        "unit_cost": 4000,
        "width_mm": 1500,
        "composition": "100% лён",
        "supplier": "Ателье Ткани",
        "category_id": cat["id"],
    })
    mid = mat["id"]
    mat_upd = _tool(anon, tok, "update_material", {"material_id": mid, "notes": "Постирать перед раскроем"})
    assert mat_upd["composition"] == "100% лён"
    assert mat_upd["supplier"] == "Ателье Ткани"
    assert mat_upd["notes"] == "Постирать перед раскроем"

    _tool(anon, tok, "manage_stock", {"action": "add_batch", "material_id": mid, "qty": 2, "unit": "m", "unit_cost": 4200})
    cut = _tool(anon, tok, "manage_stock", {"action": "add_cut", "material_id": mid, "length_mm": 3000, "width_mm": 1500})
    _tool(anon, tok, "manage_stock", {"action": "split_cut", "cut_id": cut["id"], "new_length_mm": 1200, "description": "Рукава"})
    _tool(anon, tok, "manage_stock", {"action": "adjust", "material_id": mid, "qty_delta": 0.5, "unit": "m", "comment": "Перемер"})
    mvs = _tool(anon, tok, "manage_stock", {"action": "list_movements", "material_id": mid})
    assert mvs["total"] >= 3
    mats_page = _tool(anon, tok, "list_materials", {"q": "Лён", "has_stock": True})
    assert mats_page["total"] == 1
    assert _tool(anon, tok, "get_material", {"material_id": mid})["batches"]

    # Project + BOM + reserve + consume + expense + journal + cost + duplicate
    proj = _tool(anon, tok, "create_project", {"name": "Платье А-силуэт", "project_type": "Платье", "size": "44"})
    pid = proj["id"]
    pm = _tool(anon, tok, "manage_project_materials", {
        "action": "add_material", "project_id": pid, "material_id": mid, "planned_qty": 2.5, "unit": "m", "comment": "Основная",
    })
    pm_upd = _tool(anon, tok, "manage_project_materials", {
        "action": "update_material", "project_id": pid, "pm_id": pm["id"], "planned_qty": 3.0,
    })
    assert pm_upd["comment"] == "Основная"
    assert float(pm_upd["planned_qty"]) == 3.0
    resv = _tool(anon, tok, "manage_project_materials", {
        "action": "reserve", "project_id": pid, "material_id": mid, "pm_id": pm["id"], "qty": 2.0, "unit": "m",
    })
    assert _tool(anon, tok, "manage_reservations", {"action": "list", "project_id": pid})
    _tool(anon, tok, "manage_reservations", {"action": "release", "reservation_id": resv["id"]})
    _tool(anon, tok, "manage_project_materials", {
        "action": "add_consumption", "project_id": pid, "material_id": mid, "pm_id": pm["id"], "actual_qty": 2.2, "waste_qty": 0.1, "unit": "m",
    })
    exp = _tool(anon, tok, "manage_project_expenses", {"action": "add", "project_id": pid, "name": "Молния", "amount": 500})
    _tool(anon, tok, "manage_project_expenses", {"action": "delete", "project_id": pid, "expense_id": exp["id"]})
    je = _tool(anon, tok, "manage_project_journal", {"action": "add", "project_id": pid, "text": "Крой готов"})
    assert len(_tool(anon, tok, "manage_project_journal", {"action": "list", "project_id": pid})) == 1
    _tool(anon, tok, "manage_project_journal", {"action": "delete", "project_id": pid, "entry_id": je["id"]})

    # Live timer lifecycle + manual session + summary report
    started = _tool(anon, tok, "timer_control", {"action": "start", "project_id": pid})
    assert started["status"] == "running"
    active = _tool(anon, tok, "get_active_timer")
    assert active["active"] is True
    assert active["session"]["duration_formatted"]
    _tool(anon, tok, "timer_control", {"action": "change_stage", "stage_id": stage["id"]})
    paused = _tool(anon, tok, "timer_control", {"action": "pause"})
    assert paused["status"] == "paused"
    resumed = _tool(anon, tok, "timer_control", {"action": "resume"})
    assert resumed["status"] == "running"
    completed_t = _tool(anon, tok, "timer_control", {"action": "complete"})
    assert completed_t["status"] == "completed"
    assert _tool(anon, tok, "get_active_timer")["active"] is False

    manual = _tool(anon, tok, "log_manual_work_session", {
        "project_id": pid, "duration_minutes": 90, "stage_id": stage["id"], "comment": "Посадка",
    })
    assert manual["duration_seconds"] == 5400
    _tool(anon, tok, "manage_work_session", {"action": "update", "session_id": manual["id"], "comment": "Посадка по фигуре"})
    report = _tool(anon, tok, "list_work_sessions", {"project_id": pid})
    assert report["summary"]["count"] >= 2
    assert report["summary"]["total_seconds"] >= 5400
    assert report["summary"]["by_project"] and report["summary"]["by_stage"]
    _tool(anon, tok, "manage_work_session", {"action": "delete", "session_id": manual["id"]})

    # Cost + duplicate + complete
    detail = _tool(anon, tok, "get_project", {"project_id": pid})
    assert "cost" in detail
    dup = _tool(anon, tok, "update_project", {"project_id": pid, "duplicate": True})
    assert dup["id"] != pid
    done = _tool(anon, tok, "complete_project", {"project_id": pid})
    assert done["project"]["status"] == "completed"

    # Client + measurements + order + add_payment
    cli = _tool(anon, tok, "manage_client", {
        "action": "resolve", "name": "Айгерим", "contact": "+7 777 111-22-33",
    })
    _tool(anon, tok, "manage_client", {
        "action": "update", "client_id": cli["id"], "measurements": {"chest": 88, "waist": 68},
    })
    assert _tool(anon, tok, "get_client", {"client_id": cli["id"]})["measurements"]["chest"] == 88
    assert _tool(anon, tok, "list_clients", {"q": "Айгерим"})
    ord_ = _tool(anon, tok, "manage_order", {
        "action": "create", "client_id": cli["id"], "client_name": "Айгерим",
        "project_id": pid, "total_price": 50000, "prepayment": 10000, "status": "confirmed",
    })
    ord_paid = _tool(anon, tok, "manage_order", {
        "action": "update", "order_id": ord_["id"], "add_payment": 15000,
    })
    assert float(ord_paid["prepayment"]) == 25000.0
    assert _tool(anon, tok, "get_order", {"order_id": ord_["id"]})["id"] == ord_["id"]
    assert _tool(anon, tok, "list_orders")["total"] >= 1

    # Pattern create + merge update + to_project
    pat = _tool(anon, tok, "manage_pattern", {
        "action": "create", "name": "База платья", "author": "Grasser", "sizes": "42-48", "purchase_cost": 1500,
    })
    pat_u = _tool(anon, tok, "manage_pattern", {"action": "update", "pattern_id": pat["id"], "notes": "Проверено"})
    assert pat_u["author"] == "Grasser" and pat_u["notes"] == "Проверено"
    assert _tool(anon, tok, "list_patterns", {"q": "База"})
    _tool(anon, tok, "manage_pattern", {"action": "to_project", "pattern_id": pat["id"], "size": "44"})

    # Collections + Pinterest status
    board = _tool(anon, tok, "manage_collection", {"action": "create_board", "name": "Лето 2027", "description": "Льняные образы"})
    board_u = _tool(anon, tok, "manage_collection", {"action": "update_board", "collection_id": board["id"], "tags": ["лето"]})
    assert board_u["description"] == "Льняные образы"
    item = _tool(anon, tok, "manage_collection", {"action": "add_item", "collection_id": board["id"], "kind": "note", "title": "Воротник", "text": "Стойка"})
    assert _tool(anon, tok, "list_collections", {"mode": "board_detail", "collection_id": board["id"]})["items"]
    assert _tool(anon, tok, "list_collections", {"mode": "feed"})
    _tool(anon, tok, "manage_collection", {"action": "item_to_project", "collection_id": board["id"], "item_id": item["id"]})
    assert "connected" in _tool(anon, tok, "manage_pinterest", {"action": "status"})

    # Shopping add + merge update + purchase
    shop = _tool(anon, tok, "manage_shopping", {"action": "add", "name": "Дублерин", "qty": 1.5, "unit": "m", "store": "Ткани"})
    shop_u = _tool(anon, tok, "manage_shopping", {"action": "update", "item_id": shop["id"], "qty": 2})
    assert shop_u["store"] == "Ткани" and float(shop_u["qty"]) == 2.0
    assert _tool(anon, tok, "get_shopping_list")["items"]
    _tool(anon, tok, "manage_shopping", {"action": "purchase_item", "item_id": shop["id"], "name": "Дублерин", "qty": 2, "unit": "m", "unit_cost": 1200})

    # Media upload (1x1 PNG) + view returns MCP image block + list + delete
    buf = io.BytesIO()
    Image.new("RGB", (4, 4), (184, 125, 54)).save(buf, format="PNG")
    media = _tool(anon, tok, "manage_media", {
        "action": "upload",
        "filename": "swatch.png",
        "mime_type": "image/png",
        "content_base64": base64.b64encode(buf.getvalue()).decode("ascii"),
        "owner_type": "material",
        "owner_id": mid,
    })
    viewed = _tool(anon, tok, "manage_media", {"action": "view", "media_id": media["id"], "variant": "thumb"})
    assert isinstance(viewed, list) and any(b.get("type") == "image" for b in viewed)
    _tool(anon, tok, "manage_media", {"action": "delete", "media_id": media["id"]})

    # Trash list + restore
    _tool(anon, tok, "manage_collection", {"action": "delete_board", "collection_id": board["id"]})
    trash = _tool(anon, tok, "manage_trash", {"action": "list"})
    assert trash["items"]
    t_item = next(x for x in trash["items"] if x["id"] == board["id"])
    _tool(anon, tok, "manage_trash", {"action": "restore", "kind": t_item["kind"], "item_id": board["id"]})

    # Analytics + exports + backup status
    an = _tool(anon, tok, "get_analytics", {"period": "month", "include_sessions_breakdown": True})
    assert "sessions_breakdown" in an
    csv_text = _tool(anon, tok, "export_data", {"kind": "materials_csv"})
    assert "Лён шалфейный" in csv_text
    assert _tool(anon, tok, "export_data", {"kind": "projects_csv"})
    assert _tool(anon, tok, "export_data", {"kind": "stock_movements_csv"})
    assert "storage_engine" in _tool(anon, tok, "export_data", {"kind": "backup_status"})

    # Clean error handling for missing resource/tool
    err_msg = _tool(anon, tok, "get_material", {"material_id": "nonexistent-id"}, expect_error=True)
    assert err_msg


def test_mcp_audit_fixes_spec_enums_nulls_media_and_filters(client: TestClient):
    # 1. Enum parity with backend routes
    assert set(ORDER_STATUSES) == set(ROUTE_ORDER_STATUSES)
    assert set(TRASH_KINDS) == set(TRASH_MODELS.keys())
    assert "decorative" in MATERIAL_TYPES and "consumable" in MATERIAL_TYPES
    assert "qty" in MATERIAL_SORTS and "last_used" in MATERIAL_SORTS and "stock" not in MATERIAL_SORTS
    assert set(UNITS) == {"m", "cm", "pcs", "g", "kg", "spool", "pack"}

    user_c = _new_user_client(client.app, "audit_mcp_user", "atelier-2027")
    tok = _create_token(user_c)["token"]
    anon = TestClient(client.app)

    # 2. Streamable HTTP MCP-Protocol-Version validation/echo & SSE Accept framing
    bad_ver = anon.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
        headers={"Authorization": f"Bearer {tok}", "MCP-Protocol-Version": "1999-01-01"},
    )
    assert bad_ver.status_code == 400

    ok_ver = anon.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 2, "method": "ping"},
        headers={"Authorization": f"Bearer {tok}", "MCP-Protocol-Version": "2025-03-26"},
    )
    assert ok_ver.status_code == 200
    assert ok_ver.headers.get("mcp-protocol-version") == "2025-03-26"

    sse = anon.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 3, "method": "ping"},
        headers={"Authorization": f"Bearer {tok}", "Accept": "text/event-stream"},
    )
    assert sse.status_code == 200
    assert sse.headers["content-type"].startswith("text/event-stream")
    assert "event: message\ndata: " in sse.text
    sse_payload = json.loads(sse.text.split("data: ", 1)[1].strip())
    assert sse_payload["result"] == {}

    # 3. Material creation, sorting (qty / last_used), media upload query-param attachment, clearing nulls
    cat = _tool(anon, tok, "manage_reference_data", {"entity": "category", "action": "create", "name": "Шерсть"})
    m1 = _tool(anon, tok, "create_material", {
        "name": "Твид А", "material_type": "fabric", "unit": "m", "qty": 4,
        "unit_cost": 5000, "width_mm": 1500, "category_id": cat["id"], "notes": "Временная заметка",
    })
    m2 = _tool(anon, tok, "create_material", {
        "name": "Флизелин Б", "material_type": "consumable", "unit": "m", "qty": 1, "unit_cost": 1000,
    })
    assert _tool(anon, tok, "list_materials", {"sort": "qty"})["items"][0]["id"] == m1["id"]
    assert _tool(anon, tok, "list_materials", {"sort": "last_used"})["total"] == 2

    buf = io.BytesIO()
    Image.new("RGB", (6, 6), (120, 90, 60)).save(buf, format="PNG")
    media = _tool(anon, tok, "manage_media", {
        "action": "upload",
        "filename": "tweed.png",
        "mime_type": "image/png",
        "content_base64": base64.b64encode(buf.getvalue()).decode("ascii"),
        "owner_type": "material",
        "owner_id": m1["id"],
    })
    mat_after_upload = _tool(anon, tok, "get_material", {"material_id": m1["id"]})["material"]
    assert mat_after_upload["primary_media_id"] == media["id"]
    mlist = _tool(anon, tok, "manage_media", {"action": "list", "owner_type": "material", "owner_id": m1["id"]})
    assert mlist["total"] == 1 and mlist["has_more"] is False and mlist["items"][0]["id"] == media["id"]

    # Clear nullable fields via explicit None
    m1_cleared = _tool(anon, tok, "update_material", {
        "material_id": m1["id"], "category_id": None, "width_mm": None, "notes": None,
    })
    assert m1_cleared["category_id"] is None
    assert m1_cleared["width_mm"] is None
    assert m1_cleared["notes"] == ""

    # 4. Client measurements merge vs delete-key vs replace
    cli = _tool(anon, tok, "manage_client", {
        "action": "create", "name": "Мария", "contact": "@maria",
        "measurements": {"chest": 90, "waist": 70, "hips": 96},
    })
    cli_m1 = _tool(anon, tok, "manage_client", {
        "action": "update", "client_id": cli["id"], "measurements": {"chest": 92},
    })
    assert cli_m1["measurements"] == {"chest": 92, "waist": 70, "hips": 96}
    cli_m2 = _tool(anon, tok, "manage_client", {
        "action": "update", "client_id": cli["id"], "measurements": {"waist": None},
    })
    assert cli_m2["measurements"] == {"chest": 92, "hips": 96}
    cli_m3 = _tool(anon, tok, "manage_client", {
        "action": "update", "client_id": cli["id"], "measurements": {"chest": 88}, "merge_measurements": False,
    })
    assert cli_m3["measurements"] == {"chest": 88}

    # 5. Project null clear + timer stage_name lookup (case-insensitive) + bad stage_name lists valid ones
    stage = _tool(anon, tok, "manage_reference_data", {"entity": "work_stage", "action": "create", "name": "Раскрой"})
    proj = _tool(anon, tok, "create_project", {
        "name": "Пальто", "status": "in_progress", "planned_deadline": "2027-02-01", "hourly_rate": 4000, "notes": "Тест",
    })
    proj_clr = _tool(anon, tok, "update_project", {
        "project_id": proj["id"], "planned_deadline": None, "hourly_rate": None, "notes": None,
    })
    assert proj_clr["planned_deadline"] is None
    assert proj_clr["hourly_rate"] is None
    assert proj_clr["notes"] == ""

    bad_stage = _tool(anon, tok, "timer_control", {
        "action": "start", "project_id": proj["id"], "stage_name": "Неизвестный",
    }, expect_error=True)
    assert "Раскрой" in bad_stage

    started = _tool(anon, tok, "timer_control", {
        "action": "start", "project_id": proj["id"], "stage_name": "раскрой",
    })
    assert started["stage_id"] == stage["id"]
    _tool(anon, tok, "timer_control", {"action": "complete"})
    ws_page = _tool(anon, tok, "list_work_sessions", {"project_id": proj["id"], "stage_name": "РАСКРОЙ", "limit": 10})
    assert ws_page["total"] == 1 and ws_page["has_more"] is False

    # 6. Orders: debt, due_soon, overdue, overview excludes issued (not delivered)
    today = datetime.now(UTC).date()
    o_soon = _tool(anon, tok, "manage_order", {
        "action": "create", "client_id": cli["id"], "client_name": "Мария",
        "status": "confirmed", "deadline": (today + timedelta(days=1)).isoformat(),
        "total_price": 30000, "prepayment": 10000,
    })
    o_over = _tool(anon, tok, "manage_order", {
        "action": "create", "client_id": cli["id"], "client_name": "Мария",
        "status": "in_work", "deadline": (today - timedelta(days=2)).isoformat(),
        "total_price": 20000, "prepayment": 20000,
    })
    _tool(anon, tok, "manage_order", {
        "action": "create", "client_id": cli["id"], "client_name": "Мария",
        "status": "issued", "deadline": (today - timedelta(days=1)).isoformat(),
        "total_price": 15000, "prepayment": 0,
    })
    soon_res = _tool(anon, tok, "list_orders", {"filter": "due_soon"})
    assert [x["id"] for x in soon_res["items"]] == [o_soon["id"]]
    debt_res = _tool(anon, tok, "list_orders", {"filter": "debt"})
    assert [x["id"] for x in debt_res["items"]] == [o_soon["id"]]

    # Clear order deadline via None
    o_clr = _tool(anon, tok, "manage_order", {"action": "update", "order_id": o_over["id"], "deadline": None, "notes": None})
    assert o_clr["deadline"] is None and o_clr["notes"] == ""

    # Overview counts & enrichments
    ov = _tool(anon, tok, "get_overview")
    assert ov["active_orders_count"] == 2  # excludes issued
    assert ov["due_soon_orders_count"] == 1
    assert ov["overdue_orders_count"] == 0  # cleared o_over deadline
    assert ov["active_projects_count"] >= 1
    assert any(p["id"] == proj["id"] for p in ov["active_projects"])
    assert any(s["name"] == "Раскрой" for s in ov["work_stages"])

    # Stock adjustment idempotency key + movement pagination
    _tool(anon, tok, "manage_stock", {
        "action": "adjust", "material_id": m2["id"], "qty_delta": 1, "unit": "m",
        "comment": "retry-test", "idempotency_key": "idem-adj-1",
    })
    dup_err = _tool(anon, tok, "manage_stock", {
        "action": "adjust", "material_id": m2["id"], "qty_delta": 1, "unit": "m",
        "comment": "retry-test", "idempotency_key": "idem-adj-1",
    }, expect_error=True)
    assert "уже выполнена" in dup_err
    mvs = _tool(anon, tok, "manage_stock", {"action": "list_movements", "material_id": m2["id"], "page": 1, "page_size": 1})
    assert isinstance(mvs, dict) and mvs["total"] >= 1 and len(mvs["items"]) == 1

    # Trash pagination preserves counts
    _tool(anon, tok, "manage_collection", {"action": "create_board", "name": "B1"})
    b2 = _tool(anon, tok, "manage_collection", {"action": "create_board", "name": "B2"})
    _tool(anon, tok, "manage_collection", {"action": "delete_board", "collection_id": b2["id"]})
    boards_paged = _tool(anon, tok, "list_collections", {"mode": "boards", "page": 1, "page_size": 10})
    assert boards_paged["total"] == 1 and "has_more" in boards_paged
    trash_paged = _tool(anon, tok, "manage_trash", {"action": "list", "page": 1, "page_size": 10})
    assert "counts" in trash_paged and trash_paged["total"] >= 1 and "has_more" in trash_paged


def test_mcp_full_crud_updates_and_cut_lifecycle(client: TestClient):
    user_c = _new_user_client(client.app, "crud_mcp_user", "atelier-2027")
    tok = _create_token(user_c)["token"]
    anon = TestClient(client.app)

    # 1. work_stage update (rename + sort_order)
    st = _tool(anon, tok, "manage_reference_data", {
        "entity": "work_stage", "action": "create", "name": "Смётка", "sort_order": 1,
    })
    st_upd = _tool(anon, tok, "manage_reference_data", {
        "entity": "work_stage", "action": "update", "id": st["id"], "name": "Смётка и примерка", "sort_order": 5,
    })
    assert st_upd["name"] == "Смётка и примерка" and st_upd["sort_order"] == 5

    # 2. material batch update preserves qty_received
    mat = _tool(anon, tok, "create_material", {
        "name": "Кашемир", "material_type": "fabric", "unit": "m", "qty": 3, "unit_cost": 9000,
    })
    batches = _tool(anon, tok, "get_material", {"material_id": mat["id"]})["batches"]
    bid = batches[0]["id"]
    orig_qty = float(batches[0]["qty_received"])
    b_upd = _tool(anon, tok, "manage_stock", {
        "action": "update_batch", "material_id": mat["id"], "batch_id": bid,
        "supplier": "Италия", "comment": "Партия А", "unit_cost": 9500,
    })
    assert b_upd["supplier"] == "Италия"
    assert b_upd["comment"] == "Партия А"
    assert float(b_upd["unit_cost"]) == 9500.0
    assert float(b_upd["qty_received"]) == orig_qty

    # 3. fabric cut update + reservation blocks archive_cut + release allows archive_cut
    cut = _tool(anon, tok, "manage_stock", {
        "action": "add_cut", "material_id": mat["id"], "batch_id": bid,
        "length_mm": 3000, "width_mm": 1500, "description": "Основной отрез",
    })
    cut_upd = _tool(anon, tok, "manage_stock", {
        "action": "update_cut", "cut_id": cut["id"],
        "width_mm": 1480, "remaining_length_mm": 2800, "description": "Подровнен",
    })
    assert cut_upd["width_mm"] == 1480
    assert cut_upd["remaining_length_mm"] == 2800
    assert cut_upd["description"] == "Подровнен"

    proj = _tool(anon, tok, "create_project", {"name": "Жакет", "status": "in_progress"})
    resv = _tool(anon, tok, "manage_reservations", {
        "action": "create", "project_id": proj["id"], "material_id": mat["id"],
        "batch_id": bid, "cut_id": cut["id"], "qty": 2, "unit": "m",
    })
    blocked = _tool(anon, tok, "manage_stock", {"action": "archive_cut", "cut_id": cut["id"]}, expect_error=True)
    assert "зарезерв" in blocked.lower()
    _tool(anon, tok, "manage_reservations", {"action": "release", "reservation_id": resv["id"]})
    assert _tool(anon, tok, "manage_stock", {"action": "archive_cut", "cut_id": cut["id"]})["ok"] is True

    # 4. project expense update refreshes live cost
    exp = _tool(anon, tok, "manage_project_expenses", {
        "action": "add", "project_id": proj["id"], "name": "Подкладка", "amount": 1200, "comment": "План",
    })
    exp_upd = _tool(anon, tok, "manage_project_expenses", {
        "action": "update", "project_id": proj["id"], "expense_id": exp["id"],
        "name": "Шёлковая подкладка", "amount": 2500, "comment": "Факт",
    })
    assert exp_upd["name"] == "Шёлковая подкладка" and float(exp_upd["amount"]) == 2500.0
    cost = _tool(anon, tok, "get_project", {"project_id": proj["id"]})["cost"]
    assert float(cost["expenses_total"]) == 2500.0

    # 5. project journal add with stage_name + update text & clear stage_id=None
    je = _tool(anon, tok, "manage_project_journal", {
        "action": "add", "project_id": proj["id"], "text": "Начали смётку", "stage_name": "смётка и примерка",
    })
    assert je["stage_id"] == st["id"]
    je_upd = _tool(anon, tok, "manage_project_journal", {
        "action": "update", "project_id": proj["id"], "entry_id": je["id"],
        "text": "Смётка готова", "stage_id": None,
    })
    assert je_upd["text"] == "Смётка готова" and je_upd["stage_id"] is None

    # 6. collection item update
    board = _tool(anon, tok, "manage_collection", {"action": "create_board", "name": "Осень"})
    it = _tool(anon, tok, "manage_collection", {
        "action": "add_item", "collection_id": board["id"], "kind": "link",
        "title": "Старое", "text": "Описание", "url": "https://example.com/1",
    })
    it_upd = _tool(anon, tok, "manage_collection", {
        "action": "update_item", "collection_id": board["id"], "item_id": it["id"],
        "title": "Новое название", "text": "Обновлено", "url": "https://example.com/2",
    })
    assert it_upd["title"] == "Новое название"
    assert it_upd["text"] == "Обновлено"
    assert it_upd["url"] == "https://example.com/2"

    # 7. archiving a project sets archived_at and appears in trash
    p_arch = _tool(anon, tok, "update_project", {"project_id": proj["id"], "archived": True})
    assert p_arch["archived"] is True and p_arch["archived_at"] is not None
    p_trash = _tool(anon, tok, "manage_trash", {"action": "list", "kind": "project"})
    assert any(x["id"] == proj["id"] for x in p_trash["items"])


def test_mcp_remaining_actions_full_coverage(client: TestClient):
    user_c = _new_user_client(client.app, "fullcov_mcp_user", "atelier-2027")
    tok = _create_token(user_c)["token"]
    anon = TestClient(client.app)

    # list_projects + reference delete
    cat = _tool(anon, tok, "manage_reference_data", {"entity": "category", "action": "create", "name": "Врем кат"})
    _tool(anon, tok, "manage_reference_data", {"entity": "category", "action": "delete", "id": cat["id"]})
    loc = _tool(anon, tok, "manage_reference_data", {"entity": "storage_location", "action": "create", "name": "Врем полка"})
    _tool(anon, tok, "manage_reference_data", {"entity": "storage_location", "action": "delete", "id": loc["id"]})
    st = _tool(anon, tok, "manage_reference_data", {"entity": "work_stage", "action": "create", "name": "Врем этап"})
    _tool(anon, tok, "manage_reference_data", {"entity": "work_stage", "action": "delete", "id": st["id"]})

    mat = _tool(anon, tok, "create_material", {"name": "Твил", "material_type": "fabric", "unit": "m", "qty": 1, "unit_cost": 3000})
    proj = _tool(anon, tok, "create_project", {"name": "Юбка", "status": "planned"})
    proj2 = _tool(anon, tok, "create_project", {"name": "Блуза", "status": "planned"})
    assert _tool(anon, tok, "list_projects", {"q": "Юбка", "status": "planned"})["total"] == 1

    # manage_project_materials remaining actions: remove_material, list_consumptions, link/update/unlink pattern
    pm_tmp = _tool(anon, tok, "manage_project_materials", {"action": "add_material", "project_id": proj["id"], "temp_name": "Тесьма", "planned_qty": 1, "unit": "m"})
    _tool(anon, tok, "manage_project_materials", {"action": "remove_material", "project_id": proj["id"], "pm_id": pm_tmp["id"]})
    _tool(anon, tok, "manage_project_materials", {"action": "add_material", "project_id": proj["id"], "material_id": mat["id"], "planned_qty": 5, "unit": "m"})
    _tool(anon, tok, "manage_project_materials", {"action": "add_consumption", "project_id": proj["id"], "material_id": mat["id"], "actual_qty": 0.5, "unit": "m"})
    assert len(_tool(anon, tok, "manage_project_materials", {"action": "list_consumptions", "project_id": proj["id"]})) == 1

    pat = _tool(anon, tok, "manage_pattern", {"action": "create", "name": "Юбка-трапеция", "purchase_cost": 900})
    pl = _tool(anon, tok, "manage_project_materials", {"action": "link_pattern", "project_id": proj["id"], "pattern_id": pat["id"], "cost_share": 500})
    pl_id = pl.get("id") or next(x["id"] for x in _tool(anon, tok, "get_project", {"project_id": proj["id"]})["project"]["patterns"] if x["pattern_id"] == pat["id"])
    _tool(anon, tok, "manage_project_materials", {"action": "update_pattern_share", "project_id": proj["id"], "link_id": pl_id, "cost_share": 300})
    _tool(anon, tok, "manage_project_materials", {"action": "unlink_pattern", "project_id": proj["id"], "link_id": pl_id})
    _tool(anon, tok, "manage_pattern", {"action": "delete", "pattern_id": pat["id"]})

    # Regression: get_overview reads "deficit" (singular) and shopping update clears nullable estimated_cost
    ov = _tool(anon, tok, "get_overview")
    assert ov["shopping_deficits_count"] >= 1
    shop_tmp = _tool(anon, tok, "manage_shopping", {"action": "add", "name": "Пуговица", "qty": 4, "unit": "pcs", "estimated_cost": 500})
    shop_clr = _tool(anon, tok, "manage_shopping", {"action": "update", "item_id": shop_tmp["id"], "estimated_cost": None})
    assert shop_clr["estimated_cost"] is None
    _tool(anon, tok, "manage_shopping", {"action": "delete", "item_id": shop_tmp["id"]})
    _tool(anon, tok, "manage_shopping", {
        "action": "purchase_deficit", "material_id": mat["id"], "project_id": proj["id"],
        "qty": 4.5, "unit": "m", "unit_cost": 3000, "reserve_for_project": True,
    })

    # manage_order set_current_project + delete, manage_client delete
    cli = _tool(anon, tok, "manage_client", {"action": "create", "name": "Елена"})
    ord_ = _tool(anon, tok, "manage_order", {
        "action": "create", "client_id": cli["id"], "client_name": "Елена",
        "project_ids": [proj["id"], proj2["id"]], "current_project_id": proj["id"],
    })
    assert _tool(anon, tok, "manage_order", {"action": "set_current_project", "order_id": ord_["id"], "project_id": proj2["id"]})["current_project_id"] == proj2["id"]
    _tool(anon, tok, "manage_order", {"action": "delete", "order_id": ord_["id"]})
    _tool(anon, tok, "manage_client", {"action": "delete", "client_id": cli["id"]})

    # manage_media reorder
    buf = io.BytesIO()
    Image.new("RGB", (6, 6), (200, 150, 90)).save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    im1 = _tool(anon, tok, "manage_media", {"action": "upload", "filename": "a.png", "mime_type": "image/png", "content_base64": b64, "owner_type": "material", "owner_id": mat["id"]})
    im2 = _tool(anon, tok, "manage_media", {"action": "upload", "filename": "b.png", "mime_type": "image/png", "content_base64": b64, "owner_type": "material", "owner_id": mat["id"], "replace_primary": True})
    assert _tool(anon, tok, "get_material", {"material_id": mat["id"]})["material"]["primary_media_id"] == im2["id"]
    _tool(anon, tok, "manage_media", {"action": "reorder", "ids": [im1["id"], im2["id"]]})

    # manage_collection remaining actions: reorder_items, move_item, move_items, board_to_project, delete_item
    ba = _tool(anon, tok, "manage_collection", {"action": "create_board", "name": "Доска А"})
    bb = _tool(anon, tok, "manage_collection", {"action": "create_board", "name": "Доска Б"})
    i1 = _tool(anon, tok, "manage_collection", {"action": "add_item", "collection_id": ba["id"], "kind": "note", "title": "N1"})
    i2 = _tool(anon, tok, "manage_collection", {"action": "add_item", "collection_id": ba["id"], "kind": "note", "title": "N2"})
    i3 = _tool(anon, tok, "manage_collection", {"action": "add_item", "collection_id": ba["id"], "kind": "note", "title": "N3"})
    _tool(anon, tok, "manage_collection", {"action": "reorder_items", "collection_id": ba["id"], "item_ids": [i3["id"], i1["id"], i2["id"]]})
    _tool(anon, tok, "manage_collection", {"action": "move_item", "collection_id": ba["id"], "item_id": i1["id"], "target_collection_id": bb["id"]})
    _tool(anon, tok, "manage_collection", {"action": "move_items", "item_ids": [i2["id"]], "target_collection_id": bb["id"]})
    _tool(anon, tok, "manage_collection", {"action": "board_to_project", "collection_id": bb["id"]})
    _tool(anon, tok, "manage_collection", {"action": "delete_item", "collection_id": ba["id"], "item_id": i3["id"]})
    _tool(anon, tok, "manage_collection", {"action": "delete_board", "collection_id": bb["id"]})

    # manage_pinterest local actions & clean validation errors
    _tool(anon, tok, "manage_pinterest", {"action": "list_boards"}, expect_error=True)
    _tool(anon, tok, "manage_pinterest", {"action": "link_public_board", "url": "https://evil.example/b"}, expect_error=True)
    pk = _tool(anon, tok, "manage_pinterest", {
        "action": "link_board", "board_id": "123456789", "board_name": "Тест", "auto_sync": False,
    })
    assert _tool(anon, tok, "manage_pinterest", {"action": "update_link", "link_id": pk["id"], "auto_sync": True})["auto_sync"] is True
    _tool(anon, tok, "manage_pinterest", {"action": "sync_link", "link_id": pk["id"], "limit": 1, "background": True}, expect_error=True)
    _tool(anon, tok, "manage_pinterest", {"action": "sync_all", "force": False, "background": True})
    _tool(anon, tok, "manage_pinterest", {"action": "delete_link", "link_id": pk["id"]})
    _tool(anon, tok, "manage_pinterest", {"action": "disconnect"})

    # manage_trash purge + empty (including archived collection with child items)
    _tool(anon, tok, "manage_trash", {"action": "purge", "kind": "pattern", "item_id": pat["id"]})
    _tool(anon, tok, "manage_trash", {"action": "empty"})
    assert _tool(anon, tok, "manage_trash", {"action": "list"})["total"] == 0
