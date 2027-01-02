"""OAuth 2.1 + PKCE (S256) + Dynamic Client Registration (RFC 7591) + RFC 9728 metadata for MCP."""

import base64
import hashlib
import hmac
import html
import secrets
import time
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import new_token, token_hash, verify_password
from app.database.models import McpOAuthClient, McpOAuthCode, McpToken, User, UserSession
from app.database.session import get_db
from app.services.inventory import aware

oauth_router = APIRouter()

SCOPE = "swatch:all"
CODE_TTL = timedelta(minutes=5)
TOKEN_TTL = timedelta(days=30)
OAUTH_CSRF_COOKIE = "swatch_oauth_csrf"

_LOGIN_FAILURES: dict[str, list[float]] = {}
_LOGIN_WINDOW_S = 300.0
_LOGIN_MAX_FAILS = 10


def _login_rate_ok(key: str) -> bool:
    now = time.monotonic()
    hits = [t for t in _LOGIN_FAILURES.get(key, ()) if now - t < _LOGIN_WINDOW_S]
    if not hits:
        _LOGIN_FAILURES.pop(key, None)
    return len(hits) < _LOGIN_MAX_FAILS


def _login_rate_hit(key: str) -> None:
    now = time.monotonic()
    hits = [t for t in _LOGIN_FAILURES.get(key, ()) if now - t < _LOGIN_WINDOW_S]
    hits.append(now)
    _LOGIN_FAILURES[key] = hits


def public_base_url(request: Request) -> str:
    configured = get_settings().app_base_url
    if configured:
        return configured.rstrip("/")
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme or "https"
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{proto.split(',')[0].strip()}://{host.split(',')[0].strip()}".rstrip("/")


def cors_headers(request: Request, methods: str = "GET, POST, DELETE, OPTIONS") -> dict[str, str]:
    origin = request.headers.get("origin") or "*"
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": methods,
        "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version",
        "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version",
        "Access-Control-Max-Age": "600",
        "Vary": "Origin",
    }


def www_authenticate_header(
    request: Request,
    error: str | None = None,
    description: str | None = None,
) -> str:
    base = public_base_url(request)
    parts = [
        'realm="Lapka MCP"',
        f'resource_metadata="{base}/.well-known/oauth-protected-resource"',
        f'scope="{SCOPE}"',
    ]
    if error:
        parts.append(f'error="{error}"')
    if description:
        safe = description.replace('"', "'")
        parts.append(f'error_description="{safe}"')
    return "Bearer " + ", ".join(parts)


def _is_loopback_host(host: str | None) -> bool:
    return host in ("localhost", "127.0.0.1", "::1")


def _validate_redirect_uri(uri: str) -> bool:
    if not isinstance(uri, str) or not uri or len(uri) > 1024:
        return False
    try:
        p = urlparse(uri)
    except ValueError:
        return False
    if p.fragment:
        return False
    if p.scheme == "https" and p.hostname:
        return True
    return bool(p.scheme == "http" and _is_loopback_host(p.hostname))


def _redirect_matches(requested: str, registered_list: list[str]) -> bool:
    """Exact match, plus RFC 8252 §7.3 port-agnostic matching for loopback HTTP."""
    if requested in registered_list:
        return True
    try:
        req_p = urlparse(requested)
    except ValueError:
        return False
    if req_p.scheme == "http" and _is_loopback_host(req_p.hostname):
        for reg in registered_list:
            reg_p = urlparse(reg)
            if (
                reg_p.scheme == "http"
                and _is_loopback_host(reg_p.hostname)
                and reg_p.hostname == req_p.hostname
                and reg_p.path == req_p.path
                and reg_p.query == req_p.query
            ):
                return True
    return False


def _append_query(uri: str, params: dict[str, str]) -> str:
    p = urlparse(uri)
    q = parse_qsl(p.query, keep_blank_values=True)
    for k, v in params.items():
        if v is not None:
            q.append((k, v))
    return urlunparse(p._replace(query=urlencode(q)))


def _pkce_s256(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _session_user_from_cookie(request: Request, db: Session) -> User | None:
    raw = request.cookies.get("swatch_session")
    if not raw:
        return None
    row = db.execute(
        select(UserSession, User)
        .join(User, User.id == UserSession.user_id)
        .where(UserSession.token_hash == token_hash(raw))
    ).first()
    if not row:
        return None
    sess, user = row
    if aware(sess.expires_at) < datetime.now(UTC) or user.owner_id:
        return None
    return user


def _render_consent_page(
    *,
    client_name: str,
    client_id: str,
    redirect_uri: str,
    state: str,
    code_challenge: str,
    code_challenge_method: str,
    resource: str,
    scope: str,
    csrf_token: str,
    signed_in_user: User | None,
    error_msg: str = "",
) -> str:
    esc = html.escape
    app_label = esc(client_name or "MCP-клиент")
    # Имя клиент выбирает себе сам, поэтому показываем ещё и адрес, куда уйдёт доступ
    target = esc(urlparse(redirect_uri).hostname or "")
    err_html = f'<div class="err">{esc(error_msg)}</div>' if error_msg else ""
    if signed_in_user:
        user_label = esc(signed_in_user.display_name or signed_in_user.username)
        login_block = f"""
        <div class="who">Вход выполнен: <strong>{user_label}</strong> ({esc(signed_in_user.username)})</div>
        <div class="actions">
          <button type="submit" name="decision" value="deny" class="btn btn-sec">Отмена</button>
          <button type="submit" name="decision" value="allow" class="btn btn-pri">Разрешить доступ</button>
        </div>
        """
    else:
        login_block = """
        <label class="field">
          <span>Логин или email</span>
          <input type="text" name="username" autocomplete="username" required />
        </label>
        <label class="field">
          <span>Пароль</span>
          <input type="password" name="password" autocomplete="current-password" required />
        </label>
        <div class="actions">
          <button type="submit" name="decision" value="deny" formnovalidate class="btn btn-sec">Отмена</button>
          <button type="submit" name="decision" value="allow" class="btn btn-pri">Войти и разрешить</button>
        </div>
        """
    return f"""<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Доступ для {app_label} — Лапка</title>
<style>
  :root {{
    color-scheme: light dark;
    --bg: #FEF1E8;
    --card: #FFFFFF;
    --fg: #221D17;
    --muted: #55493E;
    --border: #E6D4C5;
    --pri: #86530C;
    --pri-fg: #FFFFFF;
    --sec-bg: #F8ECE2;
    --err-bg: #FFDAD6;
    --err-fg: #580003;
  }}
  @media (prefers-color-scheme: dark) {{
    :root {{
      --bg: #18120D;
      --card: #241F19;
      --fg: #F2E6DC;
      --muted: #CFBEB0;
      --border: #473C31;
      --pri: #FDB96C;
      --pri-fg: #482900;
      --sec-bg: #29231D;
      --err-bg: #8A0008;
      --err-fg: #FFDAD6;
    }}
  }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0;
    min-height: 100svh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    background: var(--bg);
    color: var(--fg);
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }}
  .card {{
    width: 100%;
    max-width: 420px;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 24px;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.06);
  }}
  h1 {{ margin: 0 0 6px; font-size: 20px; font-weight: 600; }}
  .sub {{ margin: 0 0 16px; font-size: 14px; color: var(--muted); line-height: 1.45; }}
  .scope {{
    background: var(--sec-bg);
    border-radius: 12px;
    padding: 12px 14px;
    font-size: 13px;
    line-height: 1.45;
    margin-bottom: 16px;
  }}
  .who {{ font-size: 14px; margin-bottom: 16px; }}
  .field {{ display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; font-size: 13px; color: var(--muted); }}
  .field input {{
    width: 100%;
    font-size: 16px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--fg);
  }}
  .err {{
    background: var(--err-bg);
    color: var(--err-fg);
    border-radius: 12px;
    padding: 10px 12px;
    font-size: 13px;
    margin-bottom: 14px;
  }}
  .actions {{ display: flex; gap: 10px; margin-top: 18px; }}
  .btn {{
    flex: 1;
    min-height: 44px;
    border-radius: 999px;
    border: 0;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    padding: 10px 16px;
  }}
  .btn-pri {{ background: var(--pri); color: var(--pri-fg); }}
  .btn-sec {{ background: var(--sec-bg); color: var(--fg); }}
</style>
</head>
<body>
  <form class="card" method="post" action="/oauth/authorize">
    <h1>Подключить {app_label}?</h1>
    <p class="sub">Приложение запрашивает доступ к вашей мастерской «Лапка». Доступ получит <strong>{target}</strong>.</p>
    <div class="scope">
      <strong>Права ({esc(scope)}):</strong> чтение и управление мастерской — материалы, партии и отрезы, изделия, таймеры и учёт времени, заказы, клиенты, выкройки, идеи, покупки и аналитика.
    </div>
    {err_html}
    <input type="hidden" name="csrf_token" value="{esc(csrf_token)}" />
    <input type="hidden" name="client_id" value="{esc(client_id)}" />
    <input type="hidden" name="redirect_uri" value="{esc(redirect_uri)}" />
    <input type="hidden" name="state" value="{esc(state)}" />
    <input type="hidden" name="code_challenge" value="{esc(code_challenge)}" />
    <input type="hidden" name="code_challenge_method" value="{esc(code_challenge_method)}" />
    <input type="hidden" name="resource" value="{esc(resource)}" />
    <input type="hidden" name="scope" value="{esc(scope)}" />
    {login_block}
  </form>
</body>
</html>"""


@oauth_router.options("/.well-known/{rest:path}")
@oauth_router.options("/oauth/{rest:path}")
def oauth_options(request: Request):
    return Response(status_code=204, headers=cors_headers(request, "GET, POST, OPTIONS"))


@oauth_router.get("/.well-known/oauth-protected-resource")
@oauth_router.get("/.well-known/oauth-protected-resource/mcp")
def protected_resource_metadata(request: Request):
    base = public_base_url(request)
    return JSONResponse(
        {
            "resource": f"{base}/mcp",
            "authorization_servers": [base],
            "bearer_methods_supported": ["header"],
            "scopes_supported": [SCOPE],
        },
        headers=cors_headers(request, "GET, OPTIONS"),
    )


def _validate_resource_param(request: Request, resource: str) -> bool:
    """RFC 8707: if a resource indicator is supplied, verify its scheme and host match this server."""
    if not resource:
        return True
    try:
        rp = urlparse(resource)
        bp = urlparse(public_base_url(request))
    except Exception:
        return False
    if not rp.scheme or not rp.netloc:
        return False
    return rp.scheme.lower() == bp.scheme.lower() and rp.netloc.lower() == bp.netloc.lower()


@oauth_router.get("/.well-known/oauth-authorization-server")
@oauth_router.get("/.well-known/openid-configuration")
def auth_server_metadata(request: Request):
    base = public_base_url(request)
    return JSONResponse(
        {
            "issuer": base,
            "authorization_endpoint": f"{base}/oauth/authorize",
            "token_endpoint": f"{base}/oauth/token",
            "registration_endpoint": f"{base}/oauth/register",
            "revocation_endpoint": f"{base}/oauth/revoke",
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": ["none", "client_secret_post", "client_secret_basic"],
            "scopes_supported": [SCOPE],
        },
        headers=cors_headers(request, "GET, OPTIONS"),
    )


@oauth_router.post("/oauth/register")
async def oauth_register(request: Request, db: Session = Depends(get_db)):
    try:
        body = await request.json()
    except Exception:
        return JSONResponse({"error": "invalid_request"}, status_code=400, headers=cors_headers(request))
    redirect_uris = body.get("redirect_uris") if isinstance(body, dict) else None
    if not isinstance(redirect_uris, list) or not 0 < len(redirect_uris) <= 20:
        return JSONResponse(
            {"error": "invalid_redirect_uri", "error_description": "redirect_uris must be a list of 1 to 20 items"},
            status_code=400,
            headers=cors_headers(request),
        )
    if not all(_validate_redirect_uri(u) for u in redirect_uris):
        return JSONResponse(
            {"error": "invalid_redirect_uri", "error_description": "Only https or loopback http redirect URIs are allowed"},
            status_code=400,
            headers=cors_headers(request),
        )
    client_id = f"swc_{secrets.token_urlsafe(18)}"
    client_name = str(body.get("client_name") or "MCP Client")[:200]
    row = McpOAuthClient(client_id=client_id, client_name=client_name, redirect_uris=list(redirect_uris))
    db.add(row)
    db.commit()
    return JSONResponse(
        {
            "client_id": client_id,
            "client_name": client_name,
            "redirect_uris": list(redirect_uris),
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
            "client_id_issued_at": int(time.time()),
        },
        status_code=201,
        headers=cors_headers(request),
    )


def _validate_authorize_params(
    db: Session,
    *,
    client_id: str,
    redirect_uri: str,
    response_type: str,
    code_challenge: str,
    code_challenge_method: str,
) -> tuple[McpOAuthClient | None, str | None]:
    if response_type != "code":
        return None, "unsupported_response_type"
    if not client_id:
        return None, "missing_client_id"
    client = db.execute(select(McpOAuthClient).where(McpOAuthClient.client_id == client_id)).scalar_one_or_none()
    if not client:
        return None, "unknown_client_id"
    if not redirect_uri or not _redirect_matches(redirect_uri, client.redirect_uris or []):
        return None, "invalid_redirect_uri"
    if not code_challenge or code_challenge_method != "S256":
        return None, "invalid_pkce"
    return client, None


@oauth_router.get("/oauth/authorize")
def oauth_authorize_get(request: Request, db: Session = Depends(get_db)):
    qp = request.query_params
    client_id = qp.get("client_id", "")
    redirect_uri = qp.get("redirect_uri", "")
    response_type = qp.get("response_type", "")
    state = qp.get("state", "")
    code_challenge = qp.get("code_challenge", "")
    code_challenge_method = qp.get("code_challenge_method", "")
    resource = qp.get("resource", "")
    scope = (qp.get("scope") or SCOPE).strip()[:120] or SCOPE

    client, err_code = _validate_authorize_params(
        db,
        client_id=client_id,
        redirect_uri=redirect_uri,
        response_type=response_type,
        code_challenge=code_challenge,
        code_challenge_method=code_challenge_method,
    )
    if err_code or not client:
        return JSONResponse({"error": err_code or "invalid_request"}, status_code=400)
    if not _validate_resource_param(request, resource):
        return JSONResponse({"error": "invalid_target", "error_description": "resource must match this server"}, status_code=400)

    csrf_token = secrets.token_urlsafe(24)
    user = _session_user_from_cookie(request, db)
    page_html = _render_consent_page(
        client_name=client.client_name,
        client_id=client.client_id,
        redirect_uri=redirect_uri,
        state=state,
        code_challenge=code_challenge,
        code_challenge_method=code_challenge_method,
        resource=resource,
        scope=scope,
        csrf_token=csrf_token,
        signed_in_user=user,
    )
    resp = HTMLResponse(page_html, headers={"Cache-Control": "no-store"})
    resp.set_cookie(
        OAUTH_CSRF_COOKIE,
        csrf_token,
        httponly=True,
        samesite="lax",
        secure=get_settings().cookie_secure,
        max_age=600,
        path="/oauth",
    )
    return resp


@oauth_router.post("/oauth/authorize")
async def oauth_authorize_post(request: Request, db: Session = Depends(get_db)):
    form = await request.form()
    csrf_cookie = request.cookies.get(OAUTH_CSRF_COOKIE, "")
    csrf_form = str(form.get("csrf_token") or "")
    if not csrf_cookie or not csrf_form or not hmac.compare_digest(csrf_cookie, csrf_form):
        return JSONResponse({"error": "invalid_csrf"}, status_code=403)

    client_id = str(form.get("client_id") or "")
    redirect_uri = str(form.get("redirect_uri") or "")
    state = str(form.get("state") or "")
    code_challenge = str(form.get("code_challenge") or "")
    code_challenge_method = str(form.get("code_challenge_method") or "")
    resource = str(form.get("resource") or "")
    scope = (str(form.get("scope") or SCOPE)).strip()[:120] or SCOPE
    decision = str(form.get("decision") or "deny")

    client, err_code = _validate_authorize_params(
        db,
        client_id=client_id,
        redirect_uri=redirect_uri,
        response_type="code",
        code_challenge=code_challenge,
        code_challenge_method=code_challenge_method,
    )
    if err_code or not client:
        return JSONResponse({"error": err_code or "invalid_request"}, status_code=400)
    if not _validate_resource_param(request, resource):
        return JSONResponse({"error": "invalid_target", "error_description": "resource must match this server"}, status_code=400)

    base = public_base_url(request)
    if decision != "allow":
        params = {"error": "access_denied", "iss": base}
        if state:
            params["state"] = state
        return RedirectResponse(_append_query(redirect_uri, params), status_code=302)

    user = _session_user_from_cookie(request, db)
    if not user:
        ident = str(form.get("username") or "").strip()
        pw = str(form.get("password") or "")
        ip = request.headers.get("x-real-ip") or (request.client.host if request.client else "unknown")
        rl_key = f"{ip}:{ident.lower()}"
        if not _login_rate_ok(rl_key):
            page_html = _render_consent_page(
                client_name=client.client_name,
                client_id=client.client_id,
                redirect_uri=redirect_uri,
                state=state,
                code_challenge=code_challenge,
                code_challenge_method=code_challenge_method,
                resource=resource,
                scope=scope,
                csrf_token=csrf_cookie,
                signed_in_user=None,
                error_msg="Слишком много попыток входа. Попробуйте позже.",
            )
            return HTMLResponse(page_html, status_code=429, headers={"Cache-Control": "no-store"})
        found = db.execute(
            select(User).where((User.username == ident) | (User.email == ident.lower()))
        ).scalar_one_or_none()
        if not found or not verify_password(found.password_hash, pw):
            _login_rate_hit(rl_key)
            page_html = _render_consent_page(
                client_name=client.client_name,
                client_id=client.client_id,
                redirect_uri=redirect_uri,
                state=state,
                code_challenge=code_challenge,
                code_challenge_method=code_challenge_method,
                resource=resource,
                scope=scope,
                csrf_token=csrf_cookie,
                signed_in_user=None,
                error_msg="Неверный логин или пароль.",
            )
            return HTMLResponse(page_html, status_code=401, headers={"Cache-Control": "no-store"})
        user = found

    raw_code = secrets.token_urlsafe(36)
    db.add(
        McpOAuthCode(
            code_hash=token_hash(raw_code),
            user_id=user.id,
            client_id=client.client_id,
            redirect_uri=redirect_uri,
            code_challenge=code_challenge,
            resource=resource,
            scope=scope,
            expires_at=datetime.now(UTC) + CODE_TTL,
        )
    )
    db.commit()

    params = {"code": raw_code, "iss": base}
    if state:
        params["state"] = state
    resp = RedirectResponse(_append_query(redirect_uri, params), status_code=302)
    resp.delete_cookie(OAUTH_CSRF_COOKIE, path="/oauth")
    return resp


async def _parse_oauth_body(request: Request) -> dict[str, str]:
    ctype = (request.headers.get("content-type") or "").lower()
    if "application/json" in ctype:
        try:
            data = await request.json()
            return {str(k): str(v) for k, v in (data or {}).items() if v is not None}
        except Exception:
            return {}
    try:
        form = await request.form()
        return {str(k): str(v) for k, v in form.items()}
    except Exception:
        return {}


def _extract_basic_client_id(request: Request) -> str:
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("basic "):
        return ""
    try:
        decoded = base64.b64decode(auth[6:].strip()).decode("utf-8")
        return decoded.split(":", 1)[0]
    except Exception:
        return ""


@oauth_router.post("/oauth/token")
async def oauth_token(request: Request, db: Session = Depends(get_db)):
    data = await _parse_oauth_body(request)
    grant_type = data.get("grant_type", "")
    client_id = data.get("client_id") or _extract_basic_client_id(request)
    hdrs = {**cors_headers(request), "Cache-Control": "no-store", "Pragma": "no-cache"}
    now = datetime.now(UTC)

    if grant_type == "authorization_code":
        code = data.get("code", "")
        redirect_uri = data.get("redirect_uri", "")
        code_verifier = data.get("code_verifier", "")
        if not code or not code_verifier or not client_id:
            return JSONResponse({"error": "invalid_request"}, status_code=400, headers=hdrs)
        row = db.execute(
            select(McpOAuthCode).where(McpOAuthCode.code_hash == token_hash(code))
        ).scalar_one_or_none()
        if not row or row.used_at is not None or aware(row.expires_at) <= now:
            return JSONResponse({"error": "invalid_grant"}, status_code=400, headers=hdrs)
        if row.client_id != client_id:
            return JSONResponse({"error": "invalid_grant"}, status_code=400, headers=hdrs)
        if redirect_uri and row.redirect_uri != redirect_uri:
            return JSONResponse({"error": "invalid_grant"}, status_code=400, headers=hdrs)
        try:
            computed = _pkce_s256(code_verifier)
        except Exception:
            return JSONResponse({"error": "invalid_grant"}, status_code=400, headers=hdrs)
        if not hmac.compare_digest(computed, row.code_challenge):
            return JSONResponse({"error": "invalid_grant"}, status_code=400, headers=hdrs)

        # Код одноразовый и при двух одновременных запросах: отметку ставит только один
        claimed = db.execute(
            update(McpOAuthCode).where(McpOAuthCode.id == row.id, McpOAuthCode.used_at.is_(None)).values(used_at=now)
        )
        if claimed.rowcount != 1:
            db.rollback()
            return JSONResponse({"error": "invalid_grant"}, status_code=400, headers=hdrs)
        client = db.execute(
            select(McpOAuthClient).where(McpOAuthClient.client_id == client_id)
        ).scalar_one_or_none()
        access_token = f"swo_{new_token()}"
        refresh_token = f"swr_{new_token()}"
        db.add(
            McpToken(
                user_id=row.user_id,
                name=(client.client_name if client else "Claude")[:120],
                kind="oauth",
                client_id=client_id,
                token_prefix=access_token[:12],
                token_hash=token_hash(access_token),
                refresh_token_hash=token_hash(refresh_token),
                scope=row.scope or SCOPE,
                expires_at=now + TOKEN_TTL,
            )
        )
        db.commit()
        return JSONResponse(
            {
                "access_token": access_token,
                "token_type": "Bearer",
                "expires_in": int(TOKEN_TTL.total_seconds()),
                "refresh_token": refresh_token,
                "scope": row.scope or SCOPE,
            },
            headers=hdrs,
        )

    if grant_type == "refresh_token":
        refresh = data.get("refresh_token", "")
        if not refresh:
            return JSONResponse({"error": "invalid_request"}, status_code=400, headers=hdrs)
        tok = db.execute(
            select(McpToken).where(McpToken.refresh_token_hash == token_hash(refresh))
        ).scalar_one_or_none()
        if not tok or tok.revoked_at is not None:
            return JSONResponse({"error": "invalid_grant"}, status_code=400, headers=hdrs)
        if client_id and tok.client_id and tok.client_id != client_id:
            return JSONResponse({"error": "invalid_grant"}, status_code=400, headers=hdrs)
        new_access = f"swo_{new_token()}"
        new_refresh = f"swr_{new_token()}"
        tok.token_prefix = new_access[:12]
        tok.token_hash = token_hash(new_access)
        tok.refresh_token_hash = token_hash(new_refresh)
        tok.expires_at = now + TOKEN_TTL
        db.commit()
        return JSONResponse(
            {
                "access_token": new_access,
                "token_type": "Bearer",
                "expires_in": int(TOKEN_TTL.total_seconds()),
                "refresh_token": new_refresh,
                "scope": tok.scope or SCOPE,
            },
            headers=hdrs,
        )

    return JSONResponse({"error": "unsupported_grant_type"}, status_code=400, headers=hdrs)


@oauth_router.post("/oauth/revoke")
async def oauth_revoke(request: Request, db: Session = Depends(get_db)):
    data = await _parse_oauth_body(request)
    raw = data.get("token", "")
    if raw:
        h = token_hash(raw)
        tok = db.execute(
            select(McpToken).where((McpToken.token_hash == h) | (McpToken.refresh_token_hash == h))
        ).scalar_one_or_none()
        if tok and tok.revoked_at is None:
            tok.revoked_at = datetime.now(UTC)
            db.commit()
    return JSONResponse({"ok": True}, headers=cors_headers(request))
