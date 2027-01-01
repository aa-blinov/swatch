"""In-process tool & resource executor calling Swatch's FastAPI routes via ASGITransport."""

import base64
import json
from collections import defaultdict
from datetime import datetime
from decimal import Decimal
from typing import Any, Self

import httpx


class McpToolError(Exception):
    """User-facing error returned as MCP tool result with isError=true."""


def _fmt_duration(seconds: float | None) -> str:
    s = max(0, int(seconds or 0))
    h, rem = divmod(s, 3600)
    m, sec = divmod(rem, 60)
    if h:
        return f"{h} ч {m:02d} мин" if m else f"{h} ч"
    if m:
        return f"{m} мин {sec:02d} с" if sec and m < 5 else f"{m} мин"
    return f"{sec} с"


def _clean_params(d: dict[str, Any]) -> dict[str, str]:
    out: dict[str, str] = {}
    for k, v in d.items():
        if v is None or v == "":
            continue
        if isinstance(v, bool):
            out[k] = "true" if v else "false"
        else:
            out[k] = str(v)
    return out


def _pick(args: dict[str, Any], keys: list[str]) -> dict[str, Any]:
    return {k: args[k] for k in keys if k in args and args[k] is not None}


def _require(args: dict[str, Any], key: str) -> Any:
    val = args.get(key)
    if val is None or val == "":
        raise McpToolError(f"Не указан обязательный параметр: {key}")
    return val


def _text_result(data: Any) -> list[dict[str, Any]]:
    text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=2, default=str)
    return [{"type": "text", "text": text}]


class SwatchClient:
    def __init__(self, app: Any, raw_token: str) -> None:
        self._client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://swatch.internal",
            headers={"Authorization": f"Bearer {raw_token}"},
            timeout=60.0,
        )

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *args: object) -> None:
        await self._client.aclose()

    async def req(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        files: Any = None,
        data: dict[str, Any] | None = None,
    ) -> httpx.Response:
        resp = await self._client.request(
            method,
            f"/api/v1{path}",
            params=_clean_params(params) if params else None,
            json=json_body,
            files=files,
            data=data,
        )
        if resp.status_code >= 400:
            msg = f"HTTP {resp.status_code}"
            try:
                payload = resp.json()
                if isinstance(payload, dict):
                    if isinstance(payload.get("error"), dict) and payload["error"].get("message"):
                        msg = str(payload["error"]["message"])
                    elif payload.get("detail"):
                        msg = str(payload["detail"])
            except Exception:
                text = resp.text.strip()
                if text:
                    msg = f"HTTP {resp.status_code}: {text[:240]}"
            raise McpToolError(msg)
        return resp

    async def get_json(self, path: str, params: dict[str, Any] | None = None) -> Any:
        return (await self.req("GET", path, params=params)).json()

    async def post_json(self, path: str, body: dict[str, Any] | None = None) -> Any:
        return (await self.req("POST", path, json_body=body if body is not None else {})).json()

    async def patch_json(self, path: str, body: dict[str, Any]) -> Any:
        return (await self.req("PATCH", path, json_body=body)).json()

    async def delete_json(self, path: str) -> Any:
        r = await self.req("DELETE", path)
        if not r.content:
            return {"ok": True}
        try:
            return r.json()
        except Exception:
            return {"ok": True}


def _enrich_session(s: dict[str, Any] | None) -> dict[str, Any] | None:
    if not s:
        return None
    out = dict(s)
    secs = s.get("elapsed_seconds")
    if secs is None:
        secs = s.get("duration_seconds")
    out["duration_formatted"] = _fmt_duration(secs)
    return out


def _duration_from_args(args: dict[str, Any]) -> int | None:
    if args.get("duration_seconds") is not None:
        return int(args["duration_seconds"])
    if args.get("duration_minutes") is not None:
        return round(float(args["duration_minutes"]) * 60)
    if args.get("duration_hours") is not None:
        return round(float(args["duration_hours"]) * 3600)
    return None


def _summarize_sessions(
    sessions: list[dict[str, Any]],
    stage_names: dict[str, str],
) -> dict[str, Any]:
    total_sec = 0
    total_cost = Decimal(0)
    by_project: dict[str, dict[str, Any]] = {}
    by_stage: dict[str, dict[str, Any]] = defaultdict(lambda: {"stage_name": "", "seconds": 0, "labor_cost": 0.0, "sessions": 0})
    for s in sessions:
        secs = int(s.get("elapsed_seconds") or s.get("duration_seconds") or 0)
        cost = float(s.get("labor_cost") or 0)
        total_sec += secs
        total_cost += Decimal(str(cost))
        pid = str(s.get("project_id") or "")
        pname = s.get("project_name") or pid
        entry = by_project.setdefault(pid, {"project_id": pid, "project_name": pname, "seconds": 0, "labor_cost": 0.0, "sessions": 0})
        entry["seconds"] += secs
        entry["labor_cost"] = round(entry["labor_cost"] + cost, 2)
        entry["sessions"] += 1
        sid = str(s.get("stage_id") or "")
        sname = stage_names.get(sid, sid or "Без этапа")
        se = by_stage[sid or "none"]
        se["stage_id"] = sid or None
        se["stage_name"] = sname
        se["seconds"] += secs
        se["labor_cost"] = round(se["labor_cost"] + cost, 2)
        se["sessions"] += 1

    proj_list = [
        {**v, "hours": round(v["seconds"] / 3600, 2), "duration_formatted": _fmt_duration(v["seconds"])}
        for v in sorted(by_project.values(), key=lambda x: x["seconds"], reverse=True)
    ]
    stage_list = [
        {**v, "hours": round(v["seconds"] / 3600, 2), "duration_formatted": _fmt_duration(v["seconds"])}
        for v in sorted(by_stage.values(), key=lambda x: x["seconds"], reverse=True)
    ]
    return {
        "count": len(sessions),
        "total_seconds": total_sec,
        "total_hours": round(total_sec / 3600, 2),
        "total_duration_formatted": _fmt_duration(total_sec),
        "total_labor_cost": round(float(total_cost), 2),
        "by_project": proj_list,
        "by_stage": stage_list,
    }


def _in_date_range(iso_dt: str | None, date_from: str | None, date_to: str | None) -> bool:
    if not date_from and not date_to:
        return True
    if not iso_dt:
        return False
    try:
        dt = datetime.fromisoformat(iso_dt).date().isoformat()
    except Exception:
        dt = str(iso_dt)[:10]
    if date_from and dt < date_from[:10]:
        return False
    return not (date_to and dt > date_to[:10])


async def _fetch_overview(c: SwatchClient) -> dict[str, Any]:
    me = await c.get_json("/auth/me")
    timer = _enrich_session(await c.get_json("/work-sessions/active"))
    analytics = await c.get_json("/analytics", {"period": "month"})
    orders_resp = await c.get_json("/orders", {"page": 1, "page_size": 50})
    orders_items = orders_resp.get("items", []) if isinstance(orders_resp, dict) else orders_resp
    active_orders = [o for o in orders_items if not o.get("archived") and o.get("status") not in ("delivered", "issued", "cancelled")]
    shopping = await c.get_json("/shopping")
    return {
        "profile": {"username": me.get("username"), "display_name": me.get("display_name"), "settings": me.get("settings")},
        "active_timer": timer,
        "month_analytics": analytics,
        "active_orders_count": len(active_orders),
        "active_orders": active_orders[:15],
        "shopping_deficits_count": len(shopping.get("deficits", [])) if isinstance(shopping, dict) else 0,
        "shopping_deficits": (shopping.get("deficits", []) if isinstance(shopping, dict) else [])[:15],
        "shopping_manual_items_count": len(shopping.get("items", [])) if isinstance(shopping, dict) else 0,
    }


async def _fetch_reference(c: SwatchClient, kinds: list[str] | None = None, include_archived: bool = False) -> dict[str, Any]:
    wanted = set(kinds or ["categories", "storage_locations", "work_stages", "tags"])
    out: dict[str, Any] = {}
    if "categories" in wanted:
        out["categories"] = await c.get_json("/categories", {"include_archived": include_archived})
    if "storage_locations" in wanted:
        out["storage_locations"] = await c.get_json("/storage-locations")
    if "work_stages" in wanted:
        out["work_stages"] = await c.get_json("/work-stages")
    if "tags" in wanted:
        out["tags"] = await c.get_json("/tags")
    return out


async def read_resource(app: Any, raw_token: str, uri: str) -> dict[str, Any]:
    async with SwatchClient(app, raw_token) as c:
        if uri == "swatch://overview":
            data = await _fetch_overview(c)
        elif uri == "swatch://timer/active":
            data = _enrich_session(await c.get_json("/work-sessions/active"))
        elif uri == "swatch://reference":
            data = await _fetch_reference(c)
        elif uri == "swatch://shopping":
            data = await c.get_json("/shopping")
        else:
            raise McpToolError(f"Неизвестный ресурс: {uri}")
    return {
        "contents": [
            {
                "uri": uri,
                "mimeType": "application/json",
                "text": json.dumps(data, ensure_ascii=False, indent=2, default=str),
            }
        ]
    }


_MATERIAL_FIELDS = [
    "name", "category_id", "material_type", "base_unit", "units_per_package", "description",
    "colors", "tags", "manufacturer", "sku", "storage_location_id", "supplier", "product_url",
    "notes", "fabric_type", "composition", "width_mm", "density_gm2", "stretch",
    "stretch_direction", "shrinkage_percent", "repeat_mm", "transparency", "season", "care",
    "decatized", "cutting_notes", "primary_media_id", "archived",
]
_PATTERN_FIELDS = [
    "name", "project_type", "author", "sizes", "purchase_cost", "recommended_usage",
    "recommended_width_mm", "recommended_materials", "url", "instructions", "notes",
    "primary_media_id", "pdf_media_id",
]
_COLLECTION_FIELDS = ["name", "description", "tags", "cover_media_id", "archived"]
_SHOPPING_FIELDS = ["name", "material_id", "project_id", "qty", "unit", "estimated_cost", "store", "url"]
_PM_FIELDS = ["material_id", "batch_id", "cut_id", "temp_name", "planned_qty", "unit", "planned_unit_cost", "comment"]


async def _find_in_list(c: SwatchClient, path: str, item_id: str) -> dict[str, Any]:
    rows = await c.get_json(path)
    items = rows.get("items", []) if isinstance(rows, dict) else rows
    for row in items:
        if str(row.get("id")) == str(item_id):
            return row
    raise McpToolError(f"Запись {item_id} не найдена")


async def call_tool(app: Any, raw_token: str, name: str, args: dict[str, Any] | None) -> list[dict[str, Any]]:
    a = args or {}
    async with SwatchClient(app, raw_token) as c:
        # ---- Overview / analytics / settings / reference ----
        if name == "get_overview":
            return _text_result(await _fetch_overview(c))

        if name == "get_analytics":
            data = await c.get_json("/analytics", {
                "period": a.get("period", "month"),
                "from": a.get("from_date"),
                "to": a.get("to_date"),
                "stale_days": a.get("stale_days"),
            })
            if a.get("include_sessions_breakdown"):
                sessions = await c.get_json("/work-sessions")
                stages = await c.get_json("/work-stages")
                smap = {str(st["id"]): st.get("name", "") for st in stages}
                filtered = [s for s in sessions if _in_date_range(s.get("created_at"), a.get("from_date"), a.get("to_date"))]
                data["sessions_breakdown"] = _summarize_sessions(filtered, smap)
            return _text_result(data)

        if name == "get_settings":
            me = await c.get_json("/auth/me")
            backup = await c.get_json("/backup/status")
            return _text_result({"me": me, "backup_status": backup})

        if name == "update_settings":
            body = _pick(a, [
                "display_name", "email", "currency", "timezone", "hourly_rate", "theme",
                "length_unit", "width_unit", "project_types", "long_session_warn_hours",
            ])
            return _text_result(await c.patch_json("/settings", body))

        if name == "list_reference_data":
            return _text_result(await _fetch_reference(c, a.get("kinds"), bool(a.get("include_archived", False))))

        if name == "manage_reference_data":
            ent = _require(a, "entity")
            act = _require(a, "action")
            if ent == "category":
                if act == "create":
                    return _text_result(await c.post_json("/categories", _pick(a, ["name", "parent_id", "sort_order"])))
                cid = _require(a, "id")
                if act == "update":
                    return _text_result(await c.patch_json(f"/categories/{cid}", _pick(a, ["name", "parent_id", "sort_order"])))
                if act == "delete":
                    return _text_result(await c.delete_json(f"/categories/{cid}"))
            elif ent == "storage_location":
                if act == "create":
                    return _text_result(await c.post_json("/storage-locations", {"name": _require(a, "name")}))
                lid = _require(a, "id")
                if act == "update":
                    return _text_result(await c.patch_json(f"/storage-locations/{lid}", {"name": _require(a, "name")}))
                if act == "delete":
                    return _text_result(await c.delete_json(f"/storage-locations/{lid}"))
            elif ent == "work_stage":
                if act == "create":
                    return _text_result(await c.post_json("/work-stages", {"name": _require(a, "name")}))
                if act == "delete":
                    return _text_result(await c.delete_json(f"/work-stages/{_require(a, 'id')}"))
                raise McpToolError("Этапы работы поддерживают только create и delete")
            raise McpToolError(f"Неподдерживаемое действие: {ent}/{act}")

        # ---- Timers & work sessions ----
        if name == "get_active_timer":
            active = await c.get_json("/work-sessions/active")
            return _text_result({"active": active is not None, "session": _enrich_session(active)})

        if name == "timer_control":
            act = _require(a, "action")
            if act == "start":
                body = {"project_id": _require(a, "project_id"), **_pick(a, ["stage_id", "hourly_rate", "at"])}
                return _text_result(_enrich_session(await c.post_json("/work-sessions/start", body)))
            sid = a.get("session_id")
            if not sid:
                active = await c.get_json("/work-sessions/active")
                if not active:
                    raise McpToolError("Сейчас нет активного таймера. Укажите session_id или сначала запустите таймер.")
                sid = active["id"]
            if act == "pause":
                return _text_result(_enrich_session(await c.post_json(f"/work-sessions/{sid}/pause", _pick(a, ["at"]))))
            if act == "resume":
                return _text_result(_enrich_session(await c.post_json(f"/work-sessions/{sid}/resume", _pick(a, ["at"]))))
            if act == "complete":
                return _text_result(_enrich_session(await c.post_json(f"/work-sessions/{sid}/complete", _pick(a, ["at"]))))
            if act == "change_stage":
                return _text_result(_enrich_session(await c.post_json(f"/work-sessions/{sid}/change-stage", {"stage_id": a.get("stage_id")})))
            raise McpToolError(f"Неизвестное действие таймера: {act}")

        if name == "list_work_sessions":
            rows = await c.get_json("/work-sessions", {"project_id": a.get("project_id")})
            stages = await c.get_json("/work-stages")
            stage_map = {str(st["id"]): st.get("name", "") for st in stages}
            filtered = []
            for s in rows:
                if a.get("stage_id") and str(s.get("stage_id") or "") != str(a["stage_id"]):
                    continue
                if a.get("status") and s.get("status") != a["status"]:
                    continue
                if not _in_date_range(s.get("started_at") or s.get("created_at"), a.get("date_from"), a.get("date_to")):
                    continue
                enriched = _enrich_session(s)
                if enriched:
                    enriched["stage_name"] = stage_map.get(str(s.get("stage_id") or ""), "")
                    filtered.append(enriched)
            summary = _summarize_sessions(filtered, stage_map)
            limit = int(a.get("limit") or 100)
            return _text_result({"summary": summary, "sessions": filtered[:limit]})

        if name == "log_manual_work_session":
            dur = _duration_from_args(a)
            if not dur or dur <= 0:
                raise McpToolError("Укажите положительную длительность (duration_seconds, duration_minutes или duration_hours)")
            body = {
                "project_id": _require(a, "project_id"),
                "duration_seconds": dur,
                **_pick(a, ["stage_id", "hourly_rate", "comment"]),
            }
            return _text_result(_enrich_session(await c.post_json("/work-sessions/manual", body)))

        if name == "manage_work_session":
            act = _require(a, "action")
            sid = _require(a, "session_id")
            if act == "delete":
                return _text_result(await c.delete_json(f"/work-sessions/{sid}"))
            if act == "update":
                body = _pick(a, ["hourly_rate", "comment", "stage_id"])
                dur = _duration_from_args(a)
                if dur is not None:
                    body["duration_seconds"] = dur
                return _text_result(_enrich_session(await c.patch_json(f"/work-sessions/{sid}", body)))
            raise McpToolError(f"Неизвестное действие: {act}")

        # ---- Materials / stock / reservations ----
        if name == "list_materials":
            params = _pick(a, [
                "q", "category_id", "tag", "has_stock", "archived", "min_price", "max_price",
                "min_width_mm", "min_cut_length_mm", "min_free_piece", "sort", "page", "page_size",
            ])
            return _text_result(await c.get_json("/materials", params))

        if name == "get_material":
            mid = _require(a, "material_id")
            mat = await c.get_json(f"/materials/{mid}")
            batches = await c.get_json(f"/materials/{mid}/batches")
            return _text_result({"material": mat, "batches": batches})

        if name == "create_material":
            has_quick = any(a.get(k) is not None for k in ("qty", "cuts", "unit_cost", "total_cost"))
            unit = a.get("unit") or a.get("base_unit") or "m"
            if has_quick:
                quick_body: dict[str, Any] = {
                    "name": _require(a, "name"),
                    "material_type": a.get("material_type", "fabric"),
                    "unit": unit,
                    **_pick(a, ["category_id", "qty", "unit_cost", "total_cost", "width_mm", "media_id", "cuts"]),
                }
                created = await c.post_json("/materials/quick", quick_body)
                extra_keys = [
                    "units_per_package", "description", "colors", "tags", "manufacturer", "sku",
                    "storage_location_id", "supplier", "product_url", "notes", "fabric_type",
                    "composition", "density_gm2", "stretch", "stretch_direction", "shrinkage_percent",
                    "repeat_mm", "transparency", "season", "care", "decatized", "cutting_notes",
                ]
                extra = _pick(a, extra_keys)
                if extra:
                    patch_body = {
                        "name": created["name"],
                        "material_type": created.get("material_type", "fabric"),
                        "base_unit": created.get("base_unit", unit),
                        **extra,
                    }
                    created = await c.patch_json(f"/materials/{created['id']}", patch_body)
                return _text_result(created)
            body = _pick(a, _MATERIAL_FIELDS)
            body["name"] = _require(a, "name")
            body["base_unit"] = unit
            return _text_result(await c.post_json("/materials", body))

        if name == "update_material":
            mid = _require(a, "material_id")
            cur = await c.get_json(f"/materials/{mid}")
            merged = {k: cur[k] for k in _MATERIAL_FIELDS if k in cur}
            merged.update(_pick(a, _MATERIAL_FIELDS))
            return _text_result(await c.patch_json(f"/materials/{mid}", merged))

        if name == "manage_stock":
            act = _require(a, "action")
            if act == "add_batch":
                mid = _require(a, "material_id")
                body = _pick(a, ["qty", "unit", "unit_cost", "currency", "supplier", "purchased_at", "comment", "cuts"])
                return _text_result(await c.post_json(f"/materials/{mid}/batches", body))
            if act == "add_cut":
                mid = _require(a, "material_id")
                body = _pick(a, ["length_mm", "width_mm", "is_irregular", "description", "batch_id"])
                return _text_result(await c.post_json(f"/materials/{mid}/cuts", body))
            if act == "split_cut":
                cid = _require(a, "cut_id")
                body = {"new_length_mm": _require(a, "new_length_mm"), "description": a.get("description", "")}
                return _text_result(await c.post_json(f"/fabric-cuts/{cid}/split", body))
            if act == "adjust":
                body = _pick(a, ["material_id", "batch_id", "qty_delta", "unit", "comment"])
                return _text_result(await c.post_json("/stock-movements/adjustment", body))
            if act == "list_movements":
                return _text_result(await c.get_json("/stock-movements", _pick(a, ["material_id", "project_id"])))
            raise McpToolError(f"Неизвестное действие со складом: {act}")

        if name == "manage_reservations":
            act = _require(a, "action")
            if act == "list":
                return _text_result(await c.get_json("/reservations", _pick(a, ["project_id", "status"])))
            if act == "create":
                body = _pick(a, ["project_id", "material_id", "batch_id", "cut_id", "project_material_id", "qty", "unit"])
                return _text_result(await c.post_json("/reservations", body))
            if act == "release":
                return _text_result(await c.delete_json(f"/reservations/{_require(a, 'reservation_id')}"))
            raise McpToolError(f"Неизвестное действие с резервами: {act}")

        # ---- Projects ----
        if name == "list_projects":
            return _text_result(await c.get_json("/projects", _pick(a, ["q", "status", "archived", "page", "page_size"])))

        if name == "get_project":
            pid = _require(a, "project_id")
            proj = await c.get_json(f"/projects/{pid}")
            cost = await c.get_json(f"/projects/{pid}/cost")
            return _text_result({"project": proj, "cost": cost})

        if name == "create_project":
            body = _pick(a, [
                "name", "project_type", "size", "description", "status", "planned_deadline",
                "tags", "notes", "hourly_rate", "planned_duration_seconds", "primary_media_id",
            ])
            return _text_result(await c.post_json("/projects", body))

        if name == "update_project":
            pid = _require(a, "project_id")
            if a.get("duplicate"):
                return _text_result(await c.post_json(f"/projects/{pid}/duplicate", {}))
            body = _pick(a, [
                "name", "project_type", "size", "description", "status", "planned_deadline",
                "tags", "notes", "hourly_rate", "planned_duration_seconds", "primary_media_id", "archived",
            ])
            return _text_result(await c.patch_json(f"/projects/{pid}", body))

        if name == "complete_project":
            pid = _require(a, "project_id")
            return _text_result(await c.post_json(f"/projects/{pid}/complete", {"consumptions": a.get("consumptions") or []}))

        if name == "manage_project_materials":
            act = _require(a, "action")
            pid = _require(a, "project_id")
            if act == "add_material":
                return _text_result(await c.post_json(f"/projects/{pid}/materials", _pick(a, _PM_FIELDS)))
            if act == "update_material":
                pm_id = _require(a, "pm_id")
                proj = await c.get_json(f"/projects/{pid}")
                cur_pm = next((x for x in proj.get("materials", []) if str(x.get("id")) == str(pm_id)), None)
                if not cur_pm:
                    raise McpToolError("Материал изделия не найден")
                merged = {k: cur_pm[k] for k in _PM_FIELDS if k in cur_pm}
                merged.update(_pick(a, _PM_FIELDS))
                return _text_result(await c.patch_json(f"/projects/{pid}/materials/{pm_id}", merged))
            if act == "remove_material":
                return _text_result(await c.delete_json(f"/projects/{pid}/materials/{_require(a, 'pm_id')}"))
            if act == "reserve":
                body = {"project_id": pid, **_pick(a, ["material_id", "batch_id", "cut_id", "qty", "unit"])}
                if a.get("pm_id"):
                    body["project_material_id"] = a["pm_id"]
                return _text_result(await c.post_json(f"/projects/{pid}/reservations", body))
            if act == "add_consumption":
                body = _pick(a, ["material_id", "batch_id", "cut_id", "actual_qty", "waste_qty", "unit"])
                if a.get("pm_id"):
                    body["project_material_id"] = a["pm_id"]
                return _text_result(await c.post_json(f"/projects/{pid}/consumptions", body))
            if act == "list_consumptions":
                return _text_result(await c.get_json(f"/projects/{pid}/consumptions"))
            if act == "link_pattern":
                return _text_result(await c.post_json(f"/projects/{pid}/patterns", _pick(a, ["pattern_id", "cost_share"])))
            if act == "update_pattern_share":
                return _text_result(await c.patch_json(f"/projects/{pid}/patterns/{_require(a, 'link_id')}", {"cost_share": a.get("cost_share")}))
            if act == "unlink_pattern":
                return _text_result(await c.delete_json(f"/projects/{pid}/patterns/{_require(a, 'link_id')}"))
            raise McpToolError(f"Неизвестное действие с материалами изделия: {act}")

        if name == "manage_project_expenses":
            act = _require(a, "action")
            pid = _require(a, "project_id")
            if act == "add":
                return _text_result(await c.post_json(f"/projects/{pid}/expenses", _pick(a, ["name", "amount", "currency", "comment"])))
            if act == "delete":
                return _text_result(await c.delete_json(f"/projects/{pid}/expenses/{_require(a, 'expense_id')}"))
            raise McpToolError(f"Неизвестное действие: {act}")

        if name == "manage_project_journal":
            act = _require(a, "action")
            pid = _require(a, "project_id")
            if act == "list":
                return _text_result(await c.get_json(f"/projects/{pid}/journal"))
            if act == "add":
                return _text_result(await c.post_json(f"/projects/{pid}/journal", _pick(a, ["text", "kind", "media_ids", "stage_id"])))
            if act == "delete":
                return _text_result(await c.delete_json(f"/projects/{pid}/journal/{_require(a, 'entry_id')}"))
            raise McpToolError(f"Неизвестное действие: {act}")

        # ---- Orders & clients ----
        if name == "list_orders":
            return _text_result(await c.get_json("/orders", _pick(a, ["q", "status", "filter", "archived", "sort", "page", "page_size"])))

        if name == "get_order":
            return _text_result(await c.get_json(f"/orders/{_require(a, 'order_id')}"))

        if name == "manage_order":
            act = _require(a, "action")
            order_fields = [
                "client_id", "client_name", "contact", "description", "project_id", "project_ids",
                "current_project_id", "status", "deadline", "total_price", "prepayment", "currency", "notes", "archived",
            ]
            if act == "create":
                return _text_result(await c.post_json("/orders", _pick(a, order_fields)))
            oid = _require(a, "order_id")
            if act == "update":
                body = _pick(a, order_fields)
                if a.get("add_payment") is not None:
                    cur = await c.get_json(f"/orders/{oid}")
                    cur_prep = Decimal(str(cur.get("prepayment") or 0))
                    body["prepayment"] = float(cur_prep + Decimal(str(a["add_payment"])))
                return _text_result(await c.patch_json(f"/orders/{oid}", body))
            if act == "set_current_project":
                return _text_result(await c.post_json(f"/orders/{oid}/current-project", {"project_id": _require(a, "project_id")}))
            if act == "delete":
                return _text_result(await c.delete_json(f"/orders/{oid}"))
            raise McpToolError(f"Неизвестное действие с заказом: {act}")

        if name == "list_clients":
            return _text_result(await c.get_json("/clients", _pick(a, ["q", "page", "page_size"])))

        if name == "get_client":
            return _text_result(await c.get_json(f"/clients/{_require(a, 'client_id')}"))

        if name == "manage_client":
            act = _require(a, "action")
            if act == "create":
                return _text_result(await c.post_json("/clients", _pick(a, ["name", "contact", "measurements", "notes"])))
            if act == "resolve":
                return _text_result(await c.post_json("/clients/resolve", _pick(a, ["name", "contact"])))
            cid = _require(a, "client_id")
            if act == "update":
                return _text_result(await c.patch_json(f"/clients/{cid}", _pick(a, ["name", "contact", "measurements", "notes", "archived"])))
            if act == "delete":
                return _text_result(await c.delete_json(f"/clients/{cid}"))
            raise McpToolError(f"Неизвестное действие с клиентом: {act}")

        # ---- Patterns ----
        if name == "list_patterns":
            if a.get("pattern_id"):
                return _text_result(await c.get_json(f"/patterns/{a['pattern_id']}"))
            return _text_result(await c.get_json("/patterns", _pick(a, ["q", "project_type", "page", "page_size"])))

        if name == "manage_pattern":
            act = _require(a, "action")
            if act == "create":
                return _text_result(await c.post_json("/patterns", _pick(a, _PATTERN_FIELDS)))
            pid = _require(a, "pattern_id")
            if act == "update":
                cur = await c.get_json(f"/patterns/{pid}")
                merged = {k: cur[k] for k in _PATTERN_FIELDS if k in cur}
                merged.update(_pick(a, _PATTERN_FIELDS))
                return _text_result(await c.patch_json(f"/patterns/{pid}", merged))
            if act == "to_project":
                return _text_result(await c.post_json(f"/patterns/{pid}/to-project", _pick(a, ["name", "size", "material_id", "planned_qty", "cost_share"])))
            if act == "delete":
                return _text_result(await c.delete_json(f"/patterns/{pid}"))
            raise McpToolError(f"Неизвестное действие с выкройкой: {act}")

        # ---- Collections & Pinterest ----
        if name == "list_collections":
            mode = a.get("mode", "boards")
            if mode == "feed":
                return _text_result(await c.get_json("/collections/feed", _pick(a, ["collection_id", "q", "page", "page_size"])))
            if mode == "board_detail":
                return _text_result(await c.get_json(f"/collections/{_require(a, 'collection_id')}"))
            return _text_result(await c.get_json("/collections"))

        if name == "manage_collection":
            act = _require(a, "action")
            if act == "create_board":
                return _text_result(await c.post_json("/collections", _pick(a, _COLLECTION_FIELDS)))
            if act == "update_board":
                cid = _require(a, "collection_id")
                cur = await c.get_json(f"/collections/{cid}")
                merged = {k: cur[k] for k in _COLLECTION_FIELDS if k in cur}
                merged.update(_pick(a, _COLLECTION_FIELDS))
                return _text_result(await c.patch_json(f"/collections/{cid}", merged))
            if act == "delete_board":
                return _text_result(await c.delete_json(f"/collections/{_require(a, 'collection_id')}"))
            if act == "add_item":
                cid = _require(a, "collection_id")
                return _text_result(await c.post_json(f"/collections/{cid}/items", _pick(a, ["kind", "ref_id", "media_id", "url", "title", "text", "sort_order"])))
            if act == "delete_item":
                cid = _require(a, "collection_id")
                it_id = _require(a, "item_id")
                return _text_result(await c.delete_json(f"/collections/{cid}/items/{it_id}"))
            if act == "reorder_items":
                cid = _require(a, "collection_id")
                return _text_result(await c.patch_json(f"/collections/{cid}/reorder", {"item_ids": _require(a, "item_ids")}))
            if act == "move_item":
                cid = _require(a, "collection_id")
                it_id = _require(a, "item_id")
                body = {"collection_id": a.get("target_collection_id"), "new_name": a.get("new_name", "")}
                return _text_result(await c.post_json(f"/collections/{cid}/items/{it_id}/move", body))
            if act == "move_items":
                body = {
                    "item_ids": _require(a, "item_ids"),
                    "collection_id": a.get("target_collection_id"),
                    "new_name": a.get("new_name", ""),
                }
                return _text_result(await c.post_json("/collections/move-items", body))
            if act == "board_to_project":
                return _text_result(await c.post_json(f"/collections/{_require(a, 'collection_id')}/to-project", {}))
            if act == "item_to_project":
                cid = _require(a, "collection_id")
                it_id = _require(a, "item_id")
                return _text_result(await c.post_json(f"/collections/{cid}/items/{it_id}/to-project", {}))
            raise McpToolError(f"Неизвестное действие с досками: {act}")

        if name == "manage_pinterest":
            act = _require(a, "action")
            if act == "status":
                return _text_result(await c.get_json("/pinterest/status"))
            if act == "list_boards":
                return _text_result(await c.get_json("/pinterest/boards"))
            if act == "link_board":
                return _text_result(await c.post_json("/pinterest/links", _pick(a, ["board_id", "board_name", "board_privacy", "board_url", "collection_name", "auto_sync"])))
            if act == "link_public_board":
                return _text_result(await c.post_json("/pinterest/public-links", _pick(a, ["url", "collection_name", "auto_sync"])))
            if act == "update_link":
                return _text_result(await c.patch_json(f"/pinterest/links/{_require(a, 'link_id')}", _pick(a, ["auto_sync"])))
            if act == "delete_link":
                return _text_result(await c.delete_json(f"/pinterest/links/{_require(a, 'link_id')}"))
            if act == "sync_link":
                return _text_result(await c.post_json(f"/pinterest/links/{_require(a, 'link_id')}/sync", _pick(a, ["limit"])))
            if act == "sync_all":
                return _text_result(await c.post_json("/pinterest/sync-all", _pick(a, ["force"])))
            if act == "disconnect":
                return _text_result(await c.post_json("/pinterest/disconnect", {}))
            raise McpToolError(f"Неизвестное действие Pinterest: {act}")

        # ---- Shopping, trash, media, exports ----
        if name == "get_shopping_list":
            return _text_result(await c.get_json("/shopping"))

        if name == "manage_shopping":
            act = _require(a, "action")
            if act == "add":
                return _text_result(await c.post_json("/shopping", _pick(a, _SHOPPING_FIELDS)))
            if act == "update":
                iid = _require(a, "item_id")
                listing = await c.get_json("/shopping")
                cur = next((x for x in listing.get("items", []) if str(x.get("id")) == str(iid)), None)
                if not cur:
                    raise McpToolError("Позиция списка покупок не найдена")
                merged = {k: cur[k] for k in _SHOPPING_FIELDS if k in cur}
                merged.update(_pick(a, _SHOPPING_FIELDS))
                return _text_result(await c.patch_json(f"/shopping/{iid}", merged))
            if act == "delete":
                return _text_result(await c.delete_json(f"/shopping/{_require(a, 'item_id')}"))
            purchase_fields = ["material_id", "name", "material_type", "category_id", "qty", "unit", "unit_cost", "project_id", "reserve_for_project", "width_mm"]
            if act == "purchase_item":
                return _text_result(await c.post_json(f"/shopping/{_require(a, 'item_id')}/purchase", _pick(a, purchase_fields)))
            if act == "purchase_deficit":
                return _text_result(await c.post_json("/shopping/purchase-deficit", _pick(a, purchase_fields)))
            raise McpToolError(f"Неизвестное действие с покупками: {act}")

        if name == "manage_trash":
            act = _require(a, "action")
            if act == "list":
                return _text_result(await c.get_json("/trash", _pick(a, ["kind"])))
            if act == "restore":
                return _text_result(await c.post_json(f"/trash/{_require(a, 'kind')}/{_require(a, 'item_id')}/restore", {}))
            if act == "purge":
                return _text_result(await c.delete_json(f"/trash/{_require(a, 'kind')}/{_require(a, 'item_id')}"))
            if act == "empty":
                return _text_result(await c.delete_json("/trash"))
            raise McpToolError(f"Неизвестное действие с корзиной: {act}")

        if name == "manage_media":
            act = _require(a, "action")
            if act == "list":
                return _text_result(await c.get_json("/media", _pick(a, ["owner_type", "owner_id", "include_archived"])))
            if act == "view":
                mid = _require(a, "media_id")
                meta = await _find_in_list(c, "/media", mid)
                variant = a.get("variant", "thumb")
                resp = await c.req("GET", f"/media/{mid}/content", params={"variant": variant})
                mime = (resp.headers.get("content-type") or meta.get("mime") or "application/octet-stream").split(";")[0].strip()
                if mime.startswith("image/"):
                    return [
                        {
                            "type": "text",
                            "text": json.dumps(
                                {
                                    "id": mid,
                                    "original_name": meta.get("original_name"),
                                    "mime": mime,
                                    "variant": variant,
                                    "size_bytes": len(resp.content),
                                },
                                ensure_ascii=False,
                            ),
                        },
                        {
                            "type": "image",
                            "data": base64.b64encode(resp.content).decode("ascii"),
                            "mimeType": mime,
                        },
                    ]
                return _text_result({
                    "id": mid,
                    "original_name": meta.get("original_name"),
                    "mime": mime,
                    "size_bytes": len(resp.content),
                    "note": "Файл не является изображением (например, PDF).",
                })
            if act == "upload":
                b64 = _require(a, "content_base64")
                if "," in b64 and b64.strip().startswith("data:"):
                    b64 = b64.split(",", 1)[1]
                try:
                    raw = base64.b64decode(b64)
                except Exception as exc:
                    raise McpToolError("Некорректный base64") from exc
                fname = a.get("filename") or "upload.png"
                mime = a.get("mime_type") or "application/octet-stream"
                form_data: dict[str, Any] = {}
                if a.get("owner_type"):
                    form_data["owner_type"] = a["owner_type"]
                if a.get("owner_id"):
                    form_data["owner_id"] = a["owner_id"]
                if a.get("replace_primary"):
                    form_data["replace_primary"] = "true"
                resp = await c.req("POST", "/media/upload", files={"file": (fname, raw, mime)}, data=form_data)
                return _text_result(resp.json())
            if act == "reorder":
                return _text_result(await c.post_json("/media/reorder", {"ids": _require(a, "ids")}))
            if act == "delete":
                return _text_result(await c.delete_json(f"/media/{_require(a, 'media_id')}"))
            raise McpToolError(f"Неизвестное действие с медиа: {act}")

        if name == "export_data":
            kind = _require(a, "kind")
            if kind == "backup_status":
                return _text_result(await c.get_json("/backup/status"))
            paths = {
                "materials_csv": "/export/materials.csv",
                "stock_movements_csv": "/export/stock-movements.csv",
                "projects_csv": "/export/projects.csv",
            }
            if kind not in paths:
                raise McpToolError(f"Неизвестный тип экспорта: {kind}")
            resp = await c.req("GET", paths[kind])
            return _text_result(resp.text)

    raise McpToolError(f"Неизвестный инструмент: {name}")
