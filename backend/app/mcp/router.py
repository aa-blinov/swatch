"""Streamable HTTP MCP endpoint (/mcp) implementing JSON-RPC 2.0 (stateless)."""

from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response
from sqlalchemy.orm import Session

from app.api.deps import authenticate_bearer_token, extract_bearer_token
from app.database.session import get_db
from app.mcp.executor import McpToolError, call_tool, read_resource
from app.mcp.oauth import cors_headers, www_authenticate_header
from app.mcp.tools_catalog import PROMPTS, RESOURCES, TOOLS, render_prompt

mcp_router = APIRouter()

SUPPORTED_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
DEFAULT_VERSION = "2025-06-18"

INSTRUCTIONS = (
    "Swatch — система управления швейной мастерской (ткани, партии и отрезы, изделия, "
    "живые таймеры и учёт времени, заказы, клиенты и мерки, выкройки, доски идей и Pinterest, "
    "список покупок, корзина и аналитика). "
    "Перед действиями полезно вызвать `get_overview` или `list_reference_data`, чтобы знать "
    "текущую валюту, ставку, этапы работы, категории и активный таймер. "
    "Для запуска/паузы/завершения таймера используй `timer_control`; для отчётов по времени — "
    "`list_work_sessions` и `get_analytics`. Перед резервом или списанием проверяй свободный "
    "остаток материала через `get_material`. "
    "Always reply in the user's language (Russian by default)."
)


def _rpc_ok(msg_id: Any, result: Any) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": msg_id, "result": result}


def _rpc_err(msg_id: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": message}}


async def _handle_message(request: Request, raw_token: str, msg: Any) -> dict[str, Any] | None:
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
        return _rpc_err(None, -32600, "Invalid Request")
    method = msg.get("method")
    msg_id = msg.get("id")
    params = msg.get("params") or {}
    is_notification = "id" not in msg or msg_id is None

    if not isinstance(method, str):
        return None if is_notification else _rpc_err(msg_id, -32600, "Invalid Request")

    if method.startswith("notifications/") or method == "notifications/initialized":
        return None

    if method == "initialize":
        req_ver = params.get("protocolVersion") if isinstance(params, dict) else None
        negotiated = req_ver if req_ver in SUPPORTED_VERSIONS else DEFAULT_VERSION
        return _rpc_ok(
            msg_id,
            {
                "protocolVersion": negotiated,
                "capabilities": {
                    "tools": {"listChanged": False},
                    "resources": {"subscribe": False, "listChanged": False},
                    "prompts": {"listChanged": False},
                },
                "serverInfo": {"name": "swatch-mcp", "version": "1.0.0"},
                "instructions": INSTRUCTIONS,
            },
        )

    if method == "ping":
        return _rpc_ok(msg_id, {})

    if method == "tools/list":
        return _rpc_ok(msg_id, {"tools": TOOLS})

    if method == "tools/call":
        tname = params.get("name") if isinstance(params, dict) else None
        targs = params.get("arguments") if isinstance(params, dict) else {}
        if not isinstance(tname, str) or not tname:
            return _rpc_err(msg_id, -32602, "Missing tool name")
        try:
            content = await call_tool(request.app, raw_token, tname, targs if isinstance(targs, dict) else {})
            return _rpc_ok(msg_id, {"content": content, "isError": False})
        except McpToolError as exc:
            return _rpc_ok(msg_id, {"content": [{"type": "text", "text": str(exc)}], "isError": True})
        except Exception as exc:
            return _rpc_ok(msg_id, {"content": [{"type": "text", "text": f"Внутренняя ошибка: {exc}"}], "isError": True})

    if method == "resources/list":
        return _rpc_ok(msg_id, {"resources": RESOURCES})

    if method == "resources/read":
        uri = params.get("uri") if isinstance(params, dict) else None
        if not isinstance(uri, str) or not uri:
            return _rpc_err(msg_id, -32602, "Missing resource uri")
        try:
            return _rpc_ok(msg_id, await read_resource(request.app, raw_token, uri))
        except McpToolError as exc:
            return _rpc_err(msg_id, -32002, str(exc))

    if method == "prompts/list":
        return _rpc_ok(msg_id, {"prompts": PROMPTS})

    if method == "prompts/get":
        pname = params.get("name") if isinstance(params, dict) else None
        pargs = params.get("arguments") if isinstance(params, dict) else {}
        if not isinstance(pname, str) or not pname:
            return _rpc_err(msg_id, -32602, "Missing prompt name")
        rendered = render_prompt(pname, pargs if isinstance(pargs, dict) else {})
        if rendered is None:
            return _rpc_err(msg_id, -32602, f"Unknown prompt: {pname}")
        return _rpc_ok(msg_id, rendered)

    if is_notification:
        return None
    return _rpc_err(msg_id, -32601, f"Method not found: {method}")


def _unauthorized(request: Request, error: str | None = None, desc: str | None = None) -> JSONResponse:
    hdrs = {
        **cors_headers(request),
        "WWW-Authenticate": www_authenticate_header(request, error=error, description=desc),
    }
    body: dict[str, Any] = {"error": error or "unauthorized"}
    if desc:
        body["error_description"] = desc
    return JSONResponse(body, status_code=401, headers=hdrs)


@mcp_router.options("/mcp")
@mcp_router.options("/mcp/")
def mcp_options(request: Request):
    return Response(status_code=204, headers=cors_headers(request, "POST, DELETE, OPTIONS"))


@mcp_router.get("/mcp")
@mcp_router.get("/mcp/")
def mcp_get(request: Request):
    return Response(
        status_code=405,
        headers={**cors_headers(request, "POST, DELETE, OPTIONS"), "Allow": "POST, DELETE, OPTIONS"},
    )


@mcp_router.delete("/mcp")
@mcp_router.delete("/mcp/")
def mcp_delete(request: Request):
    return Response(status_code=204, headers=cors_headers(request, "POST, DELETE, OPTIONS"))


@mcp_router.post("/mcp")
@mcp_router.post("/mcp/")
async def mcp_post(request: Request, db: Session = Depends(get_db)):
    raw_token = extract_bearer_token(request)
    if not raw_token:
        return _unauthorized(request, desc="Authentication required")
    authed = authenticate_bearer_token(db, raw_token)
    if not authed:
        return _unauthorized(request, error="invalid_token", desc="Invalid, expired, or revoked token")

    try:
        payload = await request.json()
    except Exception:
        return JSONResponse(_rpc_err(None, -32700, "Parse error"), status_code=400, headers=cors_headers(request))

    if isinstance(payload, list):
        if not payload:
            return JSONResponse(_rpc_err(None, -32600, "Invalid Request"), status_code=400, headers=cors_headers(request))
        responses = []
        for item in payload:
            out = await _handle_message(request, raw_token, item)
            if out is not None:
                responses.append(out)
        if not responses:
            return Response(status_code=202, headers=cors_headers(request))
        return JSONResponse(responses, headers=cors_headers(request))

    out = await _handle_message(request, raw_token, payload)
    if out is None:
        return Response(status_code=202, headers=cors_headers(request))
    return JSONResponse(out, headers=cors_headers(request))
