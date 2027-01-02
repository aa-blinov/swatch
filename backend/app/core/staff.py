"""Вход помощника: принимает заказы, деньги и клиентов, но не видит себестоимость, прибыль, склад и настройки.

Запрещено всё, чего нет в списках ниже: новый адрес или новое поле ответа помощнику сами не откроются.
"""
import json

from fastapi.routing import APIRoute
from starlette.requests import Request

from app.core.errors import err

ALLOWED = {
    "GET /auth/me", "POST /auth/logout", "GET /bootstrap",
    "GET /orders", "POST /orders", "GET /orders/summary", "GET /orders/{item_id}", "PATCH /orders/{item_id}",
    "POST /orders/{item_id}/repeat", "POST /orders/{item_id}/payments", "POST /orders/{item_id}/current-project",
    "POST /orders/{item_id}/visits", "PUT /orders/{item_id}/visits/{visit_id}",
    "DELETE /orders/{item_id}/visits/{visit_id}",
    "GET /clients", "POST /clients", "POST /clients/resolve", "GET /clients/{item_id}", "PATCH /clients/{item_id}",
    "GET /projects", "GET /media/{item_id}/content",
}

FIELDS = {
    # общее
    "id", "items", "total", "page", "page_size", "count", "created_at", "updated_at", "version", "archived",
    "archived_at", "name", "notes", "note", "status", "currency", "ok",
    # заказ
    "client_id", "number", "client_name", "contact", "description", "quantity", "address", "assignee", "deadline",
    "total_price", "prepayment", "balance_due", "windows", "width", "height", "client_has_measurements",
    "project_id", "project_ids", "projects", "current_project_id", "project_name", "project_status", "is_current",
    "sort_order", "price", "primary_media_url", "project_type", "size",
    "payments", "order_id", "amount", "method", "paid_at", "author",
    "visits", "title", "starts_at", "done", "active", "overdue",
    # клиент
    "measurements", "has_measurements", "orders", "orders_count", "active_orders_count", "last_order_at",
    # вход и запуск
    "username", "display_name", "studio_name", "role", "settings", "timezone", "theme", "length_unit", "width_unit", "project_types",
    "onboarding_done", "work_mode", "requisites", "me", "active_session", "orders_summary", "shopping_summary",
    "categories", "materials", "onboarding_progress",
}


def check_access(request: Request) -> None:
    path = request.scope["route"].path.removeprefix("/api/v1")
    if f"{request.method} {path}" not in ALLOWED:
        raise err("owner_only", "Это доступно только владельцу мастерской", 403)


def scrub(data):
    if isinstance(data, list):
        return [scrub(x) for x in data]
    if isinstance(data, dict):
        # Названия мерок придумывает мастерская, внутри них фильтровать нечего
        return {k: v if k == "measurements" else scrub(v) for k, v in data.items() if k in FIELDS}
    return data


class StaffRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def scrubbed(request: Request):
            response = await handler(request)
            if getattr(request.state, "staff", None) and response.headers.get("content-type", "").startswith("application/json"):
                response.body = json.dumps(scrub(json.loads(response.body)), ensure_ascii=False).encode()
                response.headers["content-length"] = str(len(response.body))
            return response
        return scrubbed
