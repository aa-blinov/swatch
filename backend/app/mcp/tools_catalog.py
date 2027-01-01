"""Catalog of all 41 MCP tools, 4 resources, and 3 prompts for Swatch."""

from typing import Any


def _ann(read_only: bool = False, destructive: bool = False, idempotent: bool = False) -> dict[str, Any]:
    return {
        "readOnlyHint": read_only,
        "destructiveHint": destructive,
        "idempotentHint": idempotent,
        "openWorldHint": False,
    }


def _obj(props: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    schema: dict[str, Any] = {"type": "object", "properties": props}
    if required:
        schema["required"] = required
    return schema


def _tool(name: str, description: str, schema: dict[str, Any], ann: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": name,
        "description": description,
        "inputSchema": schema,
        "annotations": ann,
    }


READ = _ann(read_only=True, idempotent=True)
WRITE = _ann(read_only=False, destructive=False, idempotent=False)
UPDATE = _ann(read_only=False, destructive=False, idempotent=True)
DESTRUCT = _ann(read_only=False, destructive=True, idempotent=False)

TOOLS: list[dict[str, Any]] = [
    # ---- Overview, analytics, settings, reference ----
    _tool(
        "get_overview",
        "Get a combined snapshot of the sewing workshop: profile/settings, active timer, overdue/upcoming orders, month analytics, and shopping deficits.",
        _obj({}),
        READ,
    ),
    _tool(
        "get_analytics",
        "Get workshop analytics (profit, revenue, expenses, hours, stock value, stale fabrics, orders summary) for a period.",
        _obj({
            "period": {"type": "string", "enum": ["month", "quarter", "year", "all", "custom"], "default": "month"},
            "from_date": {"type": "string", "description": "ISO date YYYY-MM-DD when period=custom"},
            "to_date": {"type": "string", "description": "ISO date YYYY-MM-DD when period=custom"},
            "stale_days": {"type": "integer", "description": "Threshold days for stale fabrics"},
            "include_sessions_breakdown": {"type": "boolean", "default": False},
        }),
        READ,
    ),
    _tool(
        "get_settings",
        "Get current user profile, workshop settings (currency, timezone, hourly_rate, theme, units, project_types), and backup status.",
        _obj({}),
        READ,
    ),
    _tool(
        "update_settings",
        "Update workshop settings (currency, timezone, hourly_rate, display_name, email, theme, length_unit, width_unit, project_types, long_session_warn_hours).",
        _obj({
            "display_name": {"type": "string"},
            "email": {"type": "string"},
            "currency": {"type": "string", "description": "e.g. KZT, RUB, USD, EUR, KGS"},
            "timezone": {"type": "string"},
            "hourly_rate": {"type": "number"},
            "theme": {"type": "string", "enum": ["light", "dark", "system"]},
            "length_unit": {"type": "string"},
            "width_unit": {"type": "string"},
            "project_types": {"type": "array", "items": {"type": "string"}},
            "long_session_warn_hours": {"type": "integer"},
        }),
        UPDATE,
    ),
    _tool(
        "list_reference_data",
        "List workshop reference dictionaries: categories, storage_locations, work_stages, and tags.",
        _obj({
            "kinds": {
                "type": "array",
                "items": {"type": "string", "enum": ["categories", "storage_locations", "work_stages", "tags"]},
                "description": "Defaults to all four dictionaries",
            },
            "include_archived": {"type": "boolean", "default": False},
        }),
        READ,
    ),
    _tool(
        "manage_reference_data",
        "Create, update (category/storage_location), or delete/archive a category, storage_location, or work_stage.",
        _obj({
            "entity": {"type": "string", "enum": ["category", "storage_location", "work_stage"]},
            "action": {"type": "string", "enum": ["create", "update", "delete"]},
            "id": {"type": "string"},
            "name": {"type": "string"},
            "parent_id": {"type": "string"},
            "sort_order": {"type": "integer"},
        }, ["entity", "action"]),
        DESTRUCT,
    ),

    # ---- Timers & work sessions ----
    _tool(
        "get_active_timer",
        "Get the currently running or paused timer session, including live elapsed_seconds and formatted duration.",
        _obj({}),
        READ,
    ),
    _tool(
        "timer_control",
        "Control the workshop timer: start (requires project_id), pause, resume, complete, or change_stage. For non-start actions, session_id is optional and defaults to the active session.",
        _obj({
            "action": {"type": "string", "enum": ["start", "pause", "resume", "complete", "change_stage"]},
            "project_id": {"type": "string", "description": "Required when action=start"},
            "session_id": {"type": "string", "description": "Optional for pause/resume/complete/change_stage"},
            "stage_id": {"type": "string"},
            "hourly_rate": {"type": "number"},
            "at": {"type": "string", "description": "Optional ISO timestamp"},
        }, ["action"]),
        WRITE,
    ),
    _tool(
        "list_work_sessions",
        "List work/timer sessions with filters and computed summary (total_seconds, total_hours, total_labor_cost, breakdown by project and stage).",
        _obj({
            "project_id": {"type": "string"},
            "stage_id": {"type": "string"},
            "status": {"type": "string", "enum": ["running", "paused", "completed"]},
            "date_from": {"type": "string", "description": "ISO date YYYY-MM-DD"},
            "date_to": {"type": "string", "description": "ISO date YYYY-MM-DD"},
            "limit": {"type": "integer", "default": 100},
        }),
        READ,
    ),
    _tool(
        "log_manual_work_session",
        "Add a completed manual work session to a project. Provide duration_seconds, duration_minutes, or duration_hours.",
        _obj({
            "project_id": {"type": "string"},
            "duration_seconds": {"type": "integer"},
            "duration_minutes": {"type": "number"},
            "duration_hours": {"type": "number"},
            "stage_id": {"type": "string"},
            "hourly_rate": {"type": "number"},
            "comment": {"type": "string"},
        }, ["project_id"]),
        WRITE,
    ),
    _tool(
        "manage_work_session",
        "Update or delete a work session.",
        _obj({
            "action": {"type": "string", "enum": ["update", "delete"]},
            "session_id": {"type": "string"},
            "duration_seconds": {"type": "integer"},
            "duration_minutes": {"type": "number"},
            "hourly_rate": {"type": "number"},
            "comment": {"type": "string"},
            "stage_id": {"type": "string"},
        }, ["action", "session_id"]),
        DESTRUCT,
    ),

    # ---- Materials, stock, batches, cuts, reservations ----
    _tool(
        "list_materials",
        "Search and filter materials catalog (fabrics, trims, threads, etc.).",
        _obj({
            "q": {"type": "string"},
            "category_id": {"type": "string"},
            "tag": {"type": "string"},
            "has_stock": {"type": "boolean"},
            "archived": {"type": "boolean"},
            "min_price": {"type": "number"},
            "max_price": {"type": "number"},
            "min_width_mm": {"type": "integer"},
            "min_cut_length_mm": {"type": "integer"},
            "min_free_piece": {"type": "number"},
            "sort": {"type": "string", "enum": ["created_desc", "name", "price", "stock"]},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }),
        READ,
    ),
    _tool(
        "get_material",
        "Get full details of a material including stock levels, cuts, batches, and media.",
        _obj({"material_id": {"type": "string"}}, ["material_id"]),
        READ,
    ),
    _tool(
        "create_material",
        "Create a material. If qty, cuts, unit_cost, or total_cost is passed, uses quick creation (with initial batch/stock) and patches any extra detailed fields.",
        _obj({
            "name": {"type": "string"},
            "material_type": {"type": "string", "enum": ["fabric", "accessory", "thread", "interfacing", "lining", "other"], "default": "fabric"},
            "base_unit": {"type": "string", "description": "m, pcs, spool, set, g, etc. (or alias unit)"},
            "unit": {"type": "string"},
            "category_id": {"type": "string"},
            "qty": {"type": "number"},
            "unit_cost": {"type": "number"},
            "total_cost": {"type": "number"},
            "width_mm": {"type": "integer"},
            "density_gm2": {"type": "integer"},
            "composition": {"type": "string"},
            "fabric_type": {"type": "string"},
            "colors": {"type": "array", "items": {"type": "string"}},
            "tags": {"type": "array", "items": {"type": "string"}},
            "supplier": {"type": "string"},
            "manufacturer": {"type": "string"},
            "sku": {"type": "string"},
            "storage_location_id": {"type": "string"},
            "product_url": {"type": "string"},
            "description": {"type": "string"},
            "notes": {"type": "string"},
            "stretch": {"type": "string"},
            "stretch_direction": {"type": "string"},
            "shrinkage_percent": {"type": "number"},
            "repeat_mm": {"type": "integer"},
            "transparency": {"type": "string"},
            "season": {"type": "string"},
            "care": {"type": "string"},
            "decatized": {"type": "boolean"},
            "cutting_notes": {"type": "string"},
            "units_per_package": {"type": "number"},
            "media_id": {"type": "string"},
            "cuts": {"type": "array", "items": {"type": "object"}},
        }, ["name"]),
        WRITE,
    ),
    _tool(
        "update_material",
        "Partially update a material (fetches current values and merges so untouched fields are preserved). Use archived=true to archive.",
        _obj({
            "material_id": {"type": "string"},
            "name": {"type": "string"},
            "category_id": {"type": "string"},
            "material_type": {"type": "string"},
            "base_unit": {"type": "string"},
            "units_per_package": {"type": "number"},
            "description": {"type": "string"},
            "colors": {"type": "array", "items": {"type": "string"}},
            "tags": {"type": "array", "items": {"type": "string"}},
            "manufacturer": {"type": "string"},
            "sku": {"type": "string"},
            "storage_location_id": {"type": "string"},
            "supplier": {"type": "string"},
            "product_url": {"type": "string"},
            "notes": {"type": "string"},
            "fabric_type": {"type": "string"},
            "composition": {"type": "string"},
            "width_mm": {"type": "integer"},
            "density_gm2": {"type": "integer"},
            "stretch": {"type": "string"},
            "stretch_direction": {"type": "string"},
            "shrinkage_percent": {"type": "number"},
            "repeat_mm": {"type": "integer"},
            "transparency": {"type": "string"},
            "season": {"type": "string"},
            "care": {"type": "string"},
            "decatized": {"type": "boolean"},
            "cutting_notes": {"type": "string"},
            "primary_media_id": {"type": "string"},
            "archived": {"type": "boolean"},
        }, ["material_id"]),
        UPDATE,
    ),
    _tool(
        "manage_stock",
        "Manage material stock: add_batch (purchase), add_cut, split_cut, adjust (+/- qty), or list_movements.",
        _obj({
            "action": {"type": "string", "enum": ["add_batch", "add_cut", "split_cut", "adjust", "list_movements"]},
            "material_id": {"type": "string"},
            "batch_id": {"type": "string"},
            "cut_id": {"type": "string"},
            "project_id": {"type": "string"},
            "qty": {"type": "number"},
            "qty_delta": {"type": "number"},
            "unit": {"type": "string"},
            "unit_cost": {"type": "number"},
            "currency": {"type": "string"},
            "supplier": {"type": "string"},
            "purchased_at": {"type": "string"},
            "comment": {"type": "string"},
            "cuts": {"type": "array", "items": {"type": "object"}},
            "length_mm": {"type": "integer"},
            "width_mm": {"type": "integer"},
            "new_length_mm": {"type": "integer"},
            "is_irregular": {"type": "boolean"},
            "description": {"type": "string"},
        }, ["action"]),
        WRITE,
    ),
    _tool(
        "manage_reservations",
        "List, create, or release stock reservations tying materials to projects.",
        _obj({
            "action": {"type": "string", "enum": ["list", "create", "release"]},
            "reservation_id": {"type": "string"},
            "project_id": {"type": "string"},
            "material_id": {"type": "string"},
            "batch_id": {"type": "string"},
            "cut_id": {"type": "string"},
            "project_material_id": {"type": "string"},
            "qty": {"type": "number"},
            "unit": {"type": "string"},
            "status": {"type": "string"},
        }, ["action"]),
        DESTRUCT,
    ),

    # ---- Projects, BOM, costing, expenses, journal ----
    _tool(
        "list_projects",
        "List sewing projects with optional search, status filter, and archive filter.",
        _obj({
            "q": {"type": "string"},
            "status": {"type": "string"},
            "archived": {"type": "boolean"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }),
        READ,
    ),
    _tool(
        "get_project",
        "Get full project details (materials plan, reservations, consumptions, expenses, patterns, journal, orders) plus live cost breakdown.",
        _obj({"project_id": {"type": "string"}}, ["project_id"]),
        READ,
    ),
    _tool(
        "create_project",
        "Create a new sewing project.",
        _obj({
            "name": {"type": "string"},
            "project_type": {"type": "string"},
            "size": {"type": "string"},
            "description": {"type": "string"},
            "status": {"type": "string"},
            "planned_deadline": {"type": "string"},
            "tags": {"type": "array", "items": {"type": "string"}},
            "notes": {"type": "string"},
            "hourly_rate": {"type": "number"},
            "planned_duration_seconds": {"type": "integer"},
            "primary_media_id": {"type": "string"},
        }, ["name"]),
        WRITE,
    ),
    _tool(
        "update_project",
        "Update a project's fields/status, archive it, or duplicate it (duplicate=true).",
        _obj({
            "project_id": {"type": "string"},
            "duplicate": {"type": "boolean", "default": False},
            "name": {"type": "string"},
            "project_type": {"type": "string"},
            "size": {"type": "string"},
            "description": {"type": "string"},
            "status": {"type": "string"},
            "planned_deadline": {"type": "string"},
            "tags": {"type": "array", "items": {"type": "string"}},
            "notes": {"type": "string"},
            "hourly_rate": {"type": "number"},
            "planned_duration_seconds": {"type": "integer"},
            "primary_media_id": {"type": "string"},
            "archived": {"type": "boolean"},
        }, ["project_id"]),
        UPDATE,
    ),
    _tool(
        "complete_project",
        "Complete a project and optionally record actual material consumptions.",
        _obj({
            "project_id": {"type": "string"},
            "consumptions": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "material_id": {"type": "string"},
                        "batch_id": {"type": "string"},
                        "cut_id": {"type": "string"},
                        "project_material_id": {"type": "string"},
                        "actual_qty": {"type": "number"},
                        "waste_qty": {"type": "number"},
                        "unit": {"type": "string"},
                    },
                    "required": ["material_id", "actual_qty"],
                },
            },
        }, ["project_id"]),
        WRITE,
    ),
    _tool(
        "manage_project_materials",
        "Manage a project's BOM, reservations, consumptions, and linked patterns.",
        _obj({
            "action": {
                "type": "string",
                "enum": [
                    "add_material",
                    "update_material",
                    "remove_material",
                    "reserve",
                    "add_consumption",
                    "list_consumptions",
                    "link_pattern",
                    "update_pattern_share",
                    "unlink_pattern",
                ],
            },
            "project_id": {"type": "string"},
            "pm_id": {"type": "string"},
            "material_id": {"type": "string"},
            "batch_id": {"type": "string"},
            "cut_id": {"type": "string"},
            "temp_name": {"type": "string"},
            "planned_qty": {"type": "number"},
            "qty": {"type": "number"},
            "actual_qty": {"type": "number"},
            "waste_qty": {"type": "number"},
            "unit": {"type": "string"},
            "planned_unit_cost": {"type": "number"},
            "comment": {"type": "string"},
            "pattern_id": {"type": "string"},
            "link_id": {"type": "string"},
            "cost_share": {"type": "number"},
        }, ["action", "project_id"]),
        DESTRUCT,
    ),
    _tool(
        "manage_project_expenses",
        "Add or delete an extra expense on a project.",
        _obj({
            "action": {"type": "string", "enum": ["add", "delete"]},
            "project_id": {"type": "string"},
            "expense_id": {"type": "string"},
            "name": {"type": "string"},
            "amount": {"type": "number"},
            "currency": {"type": "string"},
            "comment": {"type": "string"},
        }, ["action", "project_id"]),
        DESTRUCT,
    ),
    _tool(
        "manage_project_journal",
        "List, add, or delete diary/journal notes on a project.",
        _obj({
            "action": {"type": "string", "enum": ["list", "add", "delete"]},
            "project_id": {"type": "string"},
            "entry_id": {"type": "string"},
            "text": {"type": "string"},
            "kind": {"type": "string", "default": "note"},
            "media_ids": {"type": "array", "items": {"type": "string"}},
            "stage_id": {"type": "string"},
        }, ["action", "project_id"]),
        DESTRUCT,
    ),

    # ---- Orders & clients ----
    _tool(
        "list_orders",
        "List client orders with search, status, special filter (overdue, due_soon, unplanned, debt), archive, and sorting.",
        _obj({
            "q": {"type": "string"},
            "status": {"type": "string"},
            "filter": {"type": "string"},
            "archived": {"type": "boolean"},
            "sort": {"type": "string"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }),
        READ,
    ),
    _tool(
        "get_order",
        "Get full details of a single client order.",
        _obj({"order_id": {"type": "string"}}, ["order_id"]),
        READ,
    ),
    _tool(
        "manage_order",
        "Create, update (supports add_payment to increment prepayment cleanly), set_current_project, or delete an order.",
        _obj({
            "action": {"type": "string", "enum": ["create", "update", "set_current_project", "delete"]},
            "order_id": {"type": "string"},
            "client_id": {"type": "string"},
            "client_name": {"type": "string"},
            "contact": {"type": "string"},
            "description": {"type": "string"},
            "project_id": {"type": "string"},
            "project_ids": {"type": "array", "items": {"type": "string"}},
            "current_project_id": {"type": "string"},
            "status": {"type": "string"},
            "deadline": {"type": "string"},
            "total_price": {"type": "number"},
            "prepayment": {"type": "number"},
            "add_payment": {"type": "number", "description": "On action=update, adds this amount to the current prepayment"},
            "currency": {"type": "string"},
            "notes": {"type": "string"},
            "archived": {"type": "boolean"},
        }, ["action"]),
        DESTRUCT,
    ),
    _tool(
        "list_clients",
        "List or search studio clients.",
        _obj({
            "q": {"type": "string"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }),
        READ,
    ),
    _tool(
        "get_client",
        "Get full details of a client including measurements and orders.",
        _obj({"client_id": {"type": "string"}}, ["client_id"]),
        READ,
    ),
    _tool(
        "manage_client",
        "Create, resolve (find or create by name+contact), update (including measurements dict), or delete/archive a client.",
        _obj({
            "action": {"type": "string", "enum": ["create", "resolve", "update", "delete"]},
            "client_id": {"type": "string"},
            "name": {"type": "string"},
            "contact": {"type": "string"},
            "measurements": {"type": "object"},
            "notes": {"type": "string"},
            "archived": {"type": "boolean"},
        }, ["action"]),
        DESTRUCT,
    ),

    # ---- Patterns ----
    _tool(
        "list_patterns",
        "List sewing patterns or fetch a single pattern by pattern_id.",
        _obj({
            "pattern_id": {"type": "string"},
            "q": {"type": "string"},
            "project_type": {"type": "string"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }),
        READ,
    ),
    _tool(
        "manage_pattern",
        "Create, update (merges untouched fields), convert to a project (to_project), or delete a sewing pattern.",
        _obj({
            "action": {"type": "string", "enum": ["create", "update", "to_project", "delete"]},
            "pattern_id": {"type": "string"},
            "name": {"type": "string"},
            "project_type": {"type": "string"},
            "author": {"type": "string"},
            "sizes": {"type": "string"},
            "size": {"type": "string", "description": "Used when action=to_project"},
            "purchase_cost": {"type": "number"},
            "recommended_usage": {"type": "string"},
            "recommended_width_mm": {"type": "integer"},
            "recommended_materials": {"type": "string"},
            "url": {"type": "string"},
            "instructions": {"type": "string"},
            "notes": {"type": "string"},
            "primary_media_id": {"type": "string"},
            "pdf_media_id": {"type": "string"},
            "material_id": {"type": "string"},
            "planned_qty": {"type": "number"},
            "cost_share": {"type": "number"},
        }, ["action"]),
        DESTRUCT,
    ),

    # ---- Collections (ideas/boards) & Pinterest ----
    _tool(
        "list_collections",
        "Browse idea boards, unified pin feed, or a specific board's contents.",
        _obj({
            "mode": {"type": "string", "enum": ["boards", "feed", "board_detail"], "default": "boards"},
            "collection_id": {"type": "string"},
            "q": {"type": "string"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 60},
        }),
        READ,
    ),
    _tool(
        "manage_collection",
        "Manage idea boards and items: create/update/delete board, add/delete/reorder/move items, or convert a board/item into a project.",
        _obj({
            "action": {
                "type": "string",
                "enum": [
                    "create_board",
                    "update_board",
                    "delete_board",
                    "add_item",
                    "delete_item",
                    "reorder_items",
                    "move_item",
                    "move_items",
                    "board_to_project",
                    "item_to_project",
                ],
            },
            "collection_id": {"type": "string"},
            "target_collection_id": {"type": "string"},
            "item_id": {"type": "string"},
            "item_ids": {"type": "array", "items": {"type": "string"}},
            "name": {"type": "string"},
            "new_name": {"type": "string"},
            "description": {"type": "string"},
            "tags": {"type": "array", "items": {"type": "string"}},
            "cover_media_id": {"type": "string"},
            "archived": {"type": "boolean"},
            "kind": {"type": "string"},
            "ref_id": {"type": "string"},
            "media_id": {"type": "string"},
            "url": {"type": "string"},
            "title": {"type": "string"},
            "text": {"type": "string"},
            "sort_order": {"type": "integer"},
        }, ["action"]),
        DESTRUCT,
    ),
    _tool(
        "manage_pinterest",
        "Inspect and manage Pinterest integration and board sync links.",
        _obj({
            "action": {
                "type": "string",
                "enum": [
                    "status",
                    "list_boards",
                    "link_board",
                    "link_public_board",
                    "update_link",
                    "delete_link",
                    "sync_link",
                    "sync_all",
                    "disconnect",
                ],
            },
            "link_id": {"type": "string"},
            "board_id": {"type": "string"},
            "board_name": {"type": "string"},
            "board_privacy": {"type": "string"},
            "board_url": {"type": "string"},
            "url": {"type": "string"},
            "collection_name": {"type": "string"},
            "auto_sync": {"type": "boolean"},
            "limit": {"type": "integer"},
            "force": {"type": "boolean"},
        }, ["action"]),
        DESTRUCT,
    ),

    # ---- Shopping, trash, media, exports ----
    _tool(
        "get_shopping_list",
        "Get the shopping list including auto-calculated material deficits for active projects and manual items.",
        _obj({}),
        READ,
    ),
    _tool(
        "manage_shopping",
        "Add, update (merges existing fields), delete, or purchase a manual shopping item or project material deficit.",
        _obj({
            "action": {"type": "string", "enum": ["add", "update", "delete", "purchase_item", "purchase_deficit"]},
            "item_id": {"type": "string"},
            "name": {"type": "string"},
            "material_id": {"type": "string"},
            "material_type": {"type": "string"},
            "category_id": {"type": "string"},
            "project_id": {"type": "string"},
            "qty": {"type": "number"},
            "unit": {"type": "string"},
            "estimated_cost": {"type": "number"},
            "unit_cost": {"type": "number"},
            "reserve_for_project": {"type": "boolean"},
            "width_mm": {"type": "integer"},
            "store": {"type": "string"},
            "url": {"type": "string"},
        }, ["action"]),
        DESTRUCT,
    ),
    _tool(
        "manage_trash",
        "List, restore, permanently delete (purge), or empty soft-deleted items in the trash.",
        _obj({
            "action": {"type": "string", "enum": ["list", "restore", "purge", "empty"]},
            "kind": {"type": "string"},
            "item_id": {"type": "string"},
        }, ["action"]),
        DESTRUCT,
    ),
    _tool(
        "manage_media",
        "List media files, view an image (returns MCP image block so Claude can see it!), upload a base64 file, reorder, or delete.",
        _obj({
            "action": {"type": "string", "enum": ["list", "view", "upload", "reorder", "delete"]},
            "media_id": {"type": "string"},
            "owner_type": {"type": "string"},
            "owner_id": {"type": "string"},
            "include_archived": {"type": "boolean", "default": False},
            "variant": {"type": "string", "enum": ["thumb", "full"], "default": "thumb"},
            "filename": {"type": "string"},
            "mime_type": {"type": "string"},
            "content_base64": {"type": "string"},
            "replace_primary": {"type": "boolean", "default": False},
            "ids": {"type": "array", "items": {"type": "string"}},
        }, ["action"]),
        DESTRUCT,
    ),
    _tool(
        "export_data",
        "Export workshop CSV data (materials, stock movements, projects) or check backup status.",
        _obj({
            "kind": {"type": "string", "enum": ["materials_csv", "stock_movements_csv", "projects_csv", "backup_status"]},
        }, ["kind"]),
        READ,
    ),
]

RESOURCES: list[dict[str, Any]] = [
    {
        "uri": "swatch://overview",
        "name": "Workshop Overview",
        "description": "Combined snapshot: profile, settings, active timer, orders, month analytics, shopping deficits.",
        "mimeType": "application/json",
    },
    {
        "uri": "swatch://timer/active",
        "name": "Active Timer",
        "description": "Currently running or paused sewing work session.",
        "mimeType": "application/json",
    },
    {
        "uri": "swatch://reference",
        "name": "Reference Dictionaries",
        "description": "Categories, storage locations, work stages, and tags.",
        "mimeType": "application/json",
    },
    {
        "uri": "swatch://shopping",
        "name": "Shopping List",
        "description": "Material deficits for planned projects plus manual shopping items.",
        "mimeType": "application/json",
    },
]

PROMPTS: list[dict[str, Any]] = [
    {
        "name": "morning_briefing",
        "description": "Краткая утренняя сводка по мастерской: активный таймер, горящие заказы, дефицит материалов и финансы за месяц.",
        "arguments": [],
    },
    {
        "name": "new_client_order",
        "description": "Оформить новый заказ клиента: проверить клиента и мерки, подобрать ткань, создать изделие и заказ.",
        "arguments": [
            {"name": "client_name", "description": "Имя клиента", "required": False},
            {"name": "item_description", "description": "Что шьём и желаемый срок", "required": False},
        ],
    },
    {
        "name": "time_report",
        "description": "Подробный отчёт по учёту рабочего времени и стоимости труда за период.",
        "arguments": [
            {"name": "period", "description": "month | quarter | year | all", "required": False},
        ],
    },
]


def render_prompt(name: str, args: dict[str, Any]) -> dict[str, Any] | None:
    if name == "morning_briefing":
        return {
            "description": PROMPTS[0]["description"],
            "messages": [
                {
                    "role": "user",
                    "content": {
                        "type": "text",
                        "text": (
                            "Сделай короткую утреннюю сводку по мастерской Swatch. "
                            "Сначала вызови `get_overview`, затем перечисли: "
                            "1) запущен ли сейчас таймер и по какому изделию; "
                            "2) просроченные и ближайшие заказы (клиент, срок, долг); "
                            "3) каких материалов не хватает к закупке; "
                            "4) ключевые цифры за текущий месяц (выручка, прибыль, часы)."
                        ),
                    },
                }
            ],
        }
    if name == "new_client_order":
        client = (args.get("client_name") or "").strip() or "<имя клиента>"
        item = (args.get("item_description") or "").strip() or "<описание изделия>"
        return {
            "description": PROMPTS[1]["description"],
            "messages": [
                {
                    "role": "user",
                    "content": {
                        "type": "text",
                        "text": (
                            f"Помоги оформить заказ: клиент {client}, запрос: {item}. "
                            "Сначала проверь клиента через `list_clients` (и его мерки), "
                            "поищи подходящие ткани в наличии через `list_materials(has_stock=true)`, "
                            "предложи состав изделия и смету. Перед созданием заказа/изделия уточни детали."
                        ),
                    },
                }
            ],
        }
    if name == "time_report":
        period = (args.get("period") or "month").strip()
        return {
            "description": PROMPTS[2]["description"],
            "messages": [
                {
                    "role": "user",
                    "content": {
                        "type": "text",
                        "text": (
                            f"Составь отчёт по времени работы в мастерской за период `{period}`. "
                            "Вызови `get_analytics(period=...)` и `list_work_sessions(...)`, "
                            "покажи общее время, стоимость труда, разбивку по изделиям и этапам, "
                            "а также проверь, нет ли сейчас незакрытого таймера (`get_active_timer`)."
                        ),
                    },
                }
            ],
        }
    return None
