"""Streamable HTTP MCP endpoint (/mcp) implementing JSON-RPC 2.0 (stateless)."""

import json
import logging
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
logger = logging.getLogger("swatch.mcp")

SUPPORTED_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
DEFAULT_VERSION = "2025-06-18"

INSTRUCTIONS = (
    "Лапка — система управления швейной мастерской: материалы, партии и отрезы, изделия и смета, "
    "живые таймеры и учёт времени, заказы, клиенты и мерки, выкройки, доски идей и Pinterest, "
    "список покупок, медиафайлы, корзина и аналитика. "
    "Начинай с `get_overview` или `list_reference_data`, чтобы получить валюту, ставку часа, "
    "этапы работы, категории, места хранения и активный таймер. "
    "Единицы: длины и ширины в параметрах `*_mm` передаются в миллиметрах (1500 = 150 см); "
    "даты — `YYYY-MM-DD`; для очистки необязательных полей в update-инструментах передавай `null`. "
    "Таймер: `timer_control` (start → change_stage → pause/resume → complete); принимаются `stage_id` "
    "или `stage_name`. Отчёты по времени: `list_work_sessions` и `get_analytics`. "
    "Перед резервом или списанием проверяй свободный остаток через `get_material`. "
    "В `manage_client(update)` мерки по умолчанию объединяются (`merge_measurements=true`); передай "
    "`null` для удаления отдельной мерки. "
    "Архивирование (`archived=true` в `update_material`/`update_project`) переносит запись в корзину; "
    "восстановление и окончательное удаление выполняются через `manage_trash`. "
    "Перед необратимым удалением (`manage_trash` с `action=purge` или `empty`) обязательно "
    "запроси подтверждение пользователя. "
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
                "serverInfo": {"name": "lapka-mcp", "version": "1.0.0"},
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
        except (ValueError, TypeError, ArithmeticError) as exc:
            logger.warning("MCP %s: %s", tname, exc)
            return _rpc_ok(msg_id, {"content": [{"type": "text", "text": "Проверьте параметры: неверный формат значения"}], "isError": True})
        except Exception:
            # Текст исключения может содержать SQL с данными: он остаётся в журнале
            logger.exception("MCP %s failed", tname)
            return _rpc_ok(msg_id, {"content": [{"type": "text", "text": "Внутренняя ошибка сервера"}], "isError": True})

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


def _wants_sse_only(request: Request) -> bool:
    accept = (request.headers.get("accept") or "").lower()
    if "text/event-stream" not in accept:
        return False
    return "application/json" not in accept and "*/*" not in accept


def _rpc_response(request: Request, body: Any, protocol_version: str) -> Response:
    hdrs = {**cors_headers(request), "MCP-Protocol-Version": protocol_version}
    if _wants_sse_only(request):
        data = json.dumps(body, ensure_ascii=False)
        return Response(
            content=f"event: message\ndata: {data}\n\n",
            media_type="text/event-stream",
            headers={**hdrs, "Cache-Control": "no-cache"},
        )
    return JSONResponse(body, headers=hdrs)


@mcp_router.options("/mcp")
@mcp_router.options("/mcp/")
def mcp_options(request: Request):
    return Response(status_code=204, headers=cors_headers(request, "POST, DELETE, OPTIONS"))


@mcp_router.get("/mcp")
@mcp_router.get("/mcp/")
def mcp_get(request: Request, db: Session = Depends(get_db)):
    raw_token = extract_bearer_token(request)
    if not raw_token:
        return _unauthorized(request, desc="Authentication required")
    if not authenticate_bearer_token(db, raw_token):
        return _unauthorized(request, error="invalid_token", desc="Invalid, expired, or revoked token")
    return Response(
        status_code=405,
        headers={
            **cors_headers(request, "POST, DELETE, OPTIONS"),
            "Allow": "POST, DELETE, OPTIONS",
            "MCP-Protocol-Version": DEFAULT_VERSION,
        },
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
    # Инструменты берут свои соединения: держать ещё одно всё время вызова значит исчерпать пул при параллельных запросах
    db.close()

    hdr_ver = (request.headers.get("mcp-protocol-version") or "").strip()
    if hdr_ver and hdr_ver not in SUPPORTED_VERSIONS:
        return JSONResponse(
            _rpc_err(None, -32600, f"Unsupported MCP-Protocol-Version: {hdr_ver}"),
            status_code=400,
            headers={**cors_headers(request), "MCP-Protocol-Version": DEFAULT_VERSION},
        )
    protocol_version = hdr_ver or DEFAULT_VERSION

    try:
        payload = await request.json()
    except Exception:
        return JSONResponse(
            _rpc_err(None, -32700, "Parse error"),
            status_code=400,
            headers={**cors_headers(request), "MCP-Protocol-Version": protocol_version},
        )

    if isinstance(payload, list):
        if not payload:
            return JSONResponse(
                _rpc_err(None, -32600, "Invalid Request"),
                status_code=400,
                headers={**cors_headers(request), "MCP-Protocol-Version": protocol_version},
            )
        responses = []
        for item in payload:
            out = await _handle_message(request, raw_token, item)
            if out is not None:
                responses.append(out)
        if not responses:
            return Response(status_code=202, headers={**cors_headers(request), "MCP-Protocol-Version": protocol_version})
        return _rpc_response(request, responses, protocol_version)

    out = await _handle_message(request, raw_token, payload)
    if out is None:
        return Response(status_code=202, headers={**cors_headers(request), "MCP-Protocol-Version": protocol_version})
    if (
        isinstance(payload, dict)
        and payload.get("method") == "initialize"
        and isinstance(out.get("result"), dict)
        and out["result"].get("protocolVersion") in SUPPORTED_VERSIONS
    ):
        protocol_version = out["result"]["protocolVersion"]
    return _rpc_response(request, out, protocol_version)
