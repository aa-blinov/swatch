"""Catalog of all 41 MCP tools, 4 resources, and 3 prompts for Swatch."""

from typing import Any

# Exact enums matching backend routes.py & frontend/src/lib/format.ts
MATERIAL_TYPES = ["fabric", "accessory", "thread", "lining", "interfacing", "decorative", "consumable", "other"]
UNITS = ["m", "cm", "pcs", "g", "kg", "spool", "pack"]
MATERIAL_SORTS = ["created_desc", "name", "price", "qty", "last_used"]
PROJECT_STATUSES = [
    "idea", "planned", "waiting_materials", "in_progress", "paused", "completed", "archived", "cancelled",
]
ORDER_STATUSES = ["new", "confirmed", "waiting_materials", "in_work", "ready", "issued", "cancelled"]
ORDER_FILTERS = ["overdue", "due_soon", "unplanned", "unlinked", "debt"]
ORDER_SORTS = ["created_desc", "deadline"]
RESERVATION_STATUSES = ["active", "released", "consumed"]
TRASH_KINDS = [
    "material", "project", "order", "client", "pattern", "collection", "collection_item",
    "media", "expense", "journal", "shopping", "category", "storage_location", "work_stage",
]
COLLECTION_ITEM_KINDS = ["material", "project", "pattern", "media", "link", "note"]
MEDIA_OWNER_TYPES = ["material", "project", "pattern", "collection", "journal"]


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


def _nullable(schema: dict[str, Any]) -> dict[str, Any]:
    t = schema.get("type")
    if isinstance(t, str):
        return {**schema, "type": [t, "null"]}
    return schema


READ = _ann(read_only=True, idempotent=True)
WRITE = _ann(read_only=False, destructive=False, idempotent=False)
UPDATE = _ann(read_only=False, destructive=False, idempotent=True)
DESTRUCT = _ann(read_only=False, destructive=True, idempotent=False)

TOOLS: list[dict[str, Any]] = [
    # ---- Overview, analytics, settings, reference ----
    _tool(
        "get_overview",
        "Combined snapshot of the workshop: profile/settings, active timer, active/overdue/due-soon orders, active projects, work stages, month analytics, and shopping deficits. Call this first to orient yourself before making edits.",
        _obj({}),
        READ,
    ),
    _tool(
        "get_analytics",
        "Workshop analytics (revenue, expenses, profit, hours, stock value, stale fabrics, orders summary) for a period. Set include_sessions_breakdown=true for time totals grouped by project and stage.",
        _obj({
            "period": {"type": "string", "enum": ["month", "quarter", "year", "all", "custom"], "description": "Reporting window; defaults to month, or custom when dates are given"},
            "from_date": {"type": "string", "description": "Start date YYYY-MM-DD (implies period=custom)"},
            "to_date": {"type": "string", "description": "End date YYYY-MM-DD (implies period=custom)"},
            "stale_days": {"type": "integer", "description": "Days without usage to flag stale fabrics"},
            "include_sessions_breakdown": {"type": "boolean", "default": False, "description": "Include labor summary by project/stage"},
        }),
        READ,
    ),
    _tool(
        "get_settings",
        "Read current user profile, workshop settings (currency, timezone, hourly_rate, theme, units, project_types), and database/media backup status.",
        _obj({}),
        READ,
    ),
    _tool(
        "update_settings",
        "Update workshop settings. Only supplied fields are changed. Account email and password can only be changed in the web app.",
        _obj({
            "display_name": {"type": "string", "description": "Studio owner display name"},
            "currency": {"type": "string", "description": "ISO currency code (e.g. KZT, RUB, USD, EUR, KGS)"},
            "timezone": {"type": "string", "description": "IANA timezone (e.g. Asia/Almaty)"},
            "hourly_rate": {"type": "number", "description": "Default hourly labor rate"},
            "theme": {"type": "string", "enum": ["light", "dark", "system"]},
            "length_unit": {"type": "string", "description": "Display unit for length (e.g. m, cm)"},
            "width_unit": {"type": "string", "description": "Display unit for width (e.g. cm, mm)"},
            "project_types": {"type": "array", "items": {"type": "string"}, "description": "Custom garment/project type labels"},
            "long_session_warn_hours": {"type": "integer", "description": "Warn when timer runs longer than N hours"},
        }),
        UPDATE,
    ),
    _tool(
        "list_reference_data",
        "List workshop dictionaries: categories, storage_locations, work_stages, and tags. Use IDs returned here in material, project, and timer tools.",
        _obj({
            "kinds": {
                "type": "array",
                "items": {"type": "string", "enum": ["categories", "storage_locations", "work_stages", "tags"]},
                "description": "Subset to fetch; defaults to all four",
            },
            "include_archived": {"type": "boolean", "default": False, "description": "Include archived categories"},
        }),
        READ,
    ),
    _tool(
        "manage_reference_data",
        "Create, update, or delete/archive a category, storage_location, or work_stage. Deleted items go to trash and can be restored via manage_trash.",
        _obj({
            "entity": {"type": "string", "enum": ["category", "storage_location", "work_stage"]},
            "action": {"type": "string", "enum": ["create", "update", "delete"]},
            "id": {"type": "string", "description": "Required for update/delete (from list_reference_data)"},
            "name": {"type": "string", "description": "Display name (required for create)"},
            "parent_id": _nullable({"type": "string", "description": "Parent category ID; null for root"}),
            "sort_order": {"type": "integer", "description": "Display order for categories or work stages"},
        }, ["entity", "action"]),
        DESTRUCT,
    ),

    # ---- Timers & work sessions ----
    _tool(
        "get_active_timer",
        "Check whether a workshop timer is currently running or paused, returning elapsed_seconds and Russian formatted duration.",
        _obj({}),
        READ,
    ),
    _tool(
        "timer_control",
        "Control the live sewing timer: start (requires project_id), pause, resume, complete, or change_stage. For non-start actions, session_id defaults to the active timer; stage can be passed as stage_id or case-insensitive stage_name.",
        _obj({
            "action": {"type": "string", "enum": ["start", "pause", "resume", "complete", "change_stage"]},
            "project_id": {"type": "string", "description": "Required for start (from list_projects)"},
            "session_id": {"type": "string", "description": "Optional target session; defaults to active timer"},
            "stage_id": _nullable({"type": "string", "description": "Work stage ID; null clears stage on change_stage"}),
            "stage_name": {"type": "string", "description": "Case-insensitive stage name (resolved via /work-stages)"},
            "hourly_rate": {"type": "number", "description": "Override project/default rate on start"},
            "at": {"type": "string", "description": "Optional ISO 8601 timestamp"},
        }, ["action"]),
        WRITE,
    ),
    _tool(
        "list_work_sessions",
        "List work/timer sessions with computed summary (total_seconds, total_hours, total_labor_cost, breakdown by project and stage). Summary always covers all matched sessions even when sessions array is capped by limit.",
        _obj({
            "project_id": {"type": "string", "description": "Filter by project ID"},
            "stage_id": {"type": "string", "description": "Filter by stage ID"},
            "stage_name": {"type": "string", "description": "Case-insensitive stage name filter"},
            "status": {"type": "string", "enum": ["running", "paused", "completed"]},
            "date_from": {"type": "string", "description": "ISO date YYYY-MM-DD (inclusive)"},
            "date_to": {"type": "string", "description": "ISO date YYYY-MM-DD (inclusive)"},
            "limit": {"type": "integer", "default": 100, "description": "Max session rows returned (1..500)"},
        }),
        READ,
    ),
    _tool(
        "log_manual_work_session",
        "Log a completed manual work session on a project. Provide one of duration_seconds, duration_minutes, or duration_hours; stage can be given as stage_id or stage_name.",
        _obj({
            "project_id": {"type": "string", "description": "Project ID (from list_projects)"},
            "duration_seconds": {"type": "integer", "description": "Duration in seconds"},
            "duration_minutes": {"type": "number", "description": "Duration in minutes"},
            "duration_hours": {"type": "number", "description": "Duration in hours"},
            "stage_id": {"type": "string", "description": "Work stage ID"},
            "stage_name": {"type": "string", "description": "Case-insensitive stage name"},
            "hourly_rate": {"type": "number", "description": "Override labor rate"},
            "comment": {"type": "string", "description": "Short work note"},
        }, ["project_id"]),
        WRITE,
    ),
    _tool(
        "manage_work_session",
        "Edit a completed work session (duration, rate, comment, stage) or delete it. Pass null for comment to clear.",
        _obj({
            "action": {"type": "string", "enum": ["update", "delete"]},
            "session_id": {"type": "string", "description": "Session ID (from list_work_sessions)"},
            "duration_seconds": {"type": "integer", "description": "New duration in seconds"},
            "duration_minutes": {"type": "number", "description": "New duration in minutes"},
            "hourly_rate": {"type": "number", "description": "New hourly rate"},
            "comment": _nullable({"type": "string", "description": "Note; null clears"}),
            "stage_id": {"type": "string", "description": "Work stage ID"},
            "stage_name": {"type": "string", "description": "Case-insensitive stage name"},
        }, ["action", "session_id"]),
        DESTRUCT,
    ),

    # ---- Materials, stock, batches, cuts, reservations ----
    _tool(
        "list_materials",
        "Search and filter materials catalog (fabrics, trims, threads, linings, etc.) with pagination.",
        _obj({
            "q": {"type": "string", "description": "Search text"},
            "category_id": {"type": "string", "description": "Category ID (includes child categories)"},
            "tag": {"type": "string", "description": "Filter by exact tag"},
            "has_stock": {"type": "boolean", "description": "Only in-stock materials when true"},
            "archived": {"type": "boolean", "description": "Show archived materials when true"},
            "min_price": {"type": "number", "description": "Min unit cost"},
            "max_price": {"type": "number", "description": "Max unit cost"},
            "min_width_mm": {"type": "integer", "description": "Min width in mm (1500 = 150 cm)"},
            "min_cut_length_mm": {"type": "integer", "description": "Min single cut length in mm"},
            "min_free_piece": {"type": "number", "description": "Min free continuous length/qty"},
            "sort": {"type": "string", "enum": MATERIAL_SORTS, "default": "created_desc", "description": "Sort key (qty = stock quantity)"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }),
        READ,
    ),
    _tool(
        "get_material",
        "Fetch full material card including free/reserved/actual stock, fabric cuts, purchase batches, and media IDs. Always check free stock here before reserving or consuming.",
        _obj({"material_id": {"type": "string", "description": "Material ID (from list_materials)"}}, ["material_id"]),
        READ,
    ),
    _tool(
        "create_material",
        "Create a material. Passing qty, cuts, unit_cost, or total_cost uses quick creation with an initial batch and then applies any extra detail fields. Widths and repeat_mm are in millimeters (1500 = 150 cm).",
        _obj({
            "name": {"type": "string", "description": "Material name"},
            "material_type": {"type": "string", "enum": MATERIAL_TYPES, "default": "fabric"},
            "base_unit": {"type": "string", "enum": UNITS, "default": "m", "description": "Base inventory unit"},
            "unit": {"type": "string", "enum": UNITS, "description": "Alias for base_unit"},
            "category_id": {"type": "string", "description": "Category ID"},
            "qty": {"type": "number", "description": "Initial stock quantity (triggers quick create)"},
            "unit_cost": {"type": "number", "description": "Cost per unit"},
            "total_cost": {"type": "number", "description": "Total batch cost (alternative to unit_cost)"},
            "width_mm": {"type": "integer", "description": "Width in mm (1500 = 150 cm)"},
            "density_gm2": {"type": "integer", "description": "Fabric density in g/m²"},
            "composition": {"type": "string", "description": "e.g. '100% лён'"},
            "fabric_type": {"type": "string", "description": "Weave/kind"},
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
            "repeat_mm": {"type": "integer", "description": "Pattern repeat in mm"},
            "transparency": {"type": "string"},
            "season": {"type": "string"},
            "care": {"type": "string"},
            "decatized": {"type": "boolean"},
            "cutting_notes": {"type": "string"},
            "units_per_package": {"type": "number"},
            "media_id": {"type": "string", "description": "Primary image media ID"},
            "cuts": {"type": "array", "items": {"type": "object"}, "description": "Initial fabric cuts [{length_mm, width_mm, is_irregular?, description?}]"},
        }, ["name"]),
        WRITE,
    ),
    _tool(
        "update_material",
        "Partially update a material (fetches current record so omitted fields are preserved). Pass null to clear optional fields (category_id, storage_location_id, width_mm, notes, etc.) or archived=true to move to trash (reversible via archived=false or manage_trash).",
        _obj({
            "material_id": {"type": "string", "description": "Material ID (from list_materials)"},
            "name": {"type": "string"},
            "category_id": _nullable({"type": "string"}),
            "material_type": {"type": "string", "enum": MATERIAL_TYPES},
            "base_unit": {"type": "string", "enum": UNITS},
            "units_per_package": _nullable({"type": "number"}),
            "description": _nullable({"type": "string"}),
            "colors": _nullable({"type": "array", "items": {"type": "string"}}),
            "tags": _nullable({"type": "array", "items": {"type": "string"}}),
            "manufacturer": _nullable({"type": "string"}),
            "sku": _nullable({"type": "string"}),
            "storage_location_id": _nullable({"type": "string"}),
            "supplier": _nullable({"type": "string"}),
            "product_url": _nullable({"type": "string"}),
            "notes": _nullable({"type": "string"}),
            "fabric_type": _nullable({"type": "string"}),
            "composition": _nullable({"type": "string"}),
            "width_mm": _nullable({"type": "integer", "description": "Width in mm (1500 = 150 cm)"}),
            "density_gm2": _nullable({"type": "integer", "description": "g/m²"}),
            "stretch": _nullable({"type": "string"}),
            "stretch_direction": _nullable({"type": "string"}),
            "shrinkage_percent": _nullable({"type": "number"}),
            "repeat_mm": _nullable({"type": "integer", "description": "mm"}),
            "transparency": _nullable({"type": "string"}),
            "season": _nullable({"type": "string"}),
            "care": _nullable({"type": "string"}),
            "decatized": {"type": "boolean"},
            "cutting_notes": _nullable({"type": "string"}),
            "primary_media_id": _nullable({"type": "string"}),
            "archived": {"type": "boolean"},
        }, ["material_id"]),
        UPDATE,
    ),
    _tool(
        "manage_stock",
        "Manage inventory ledger: add_batch (purchase), update_batch (edit metadata without mutating qty_received), add_cut, update_cut, archive_cut (fails if cut has active reservation), split_cut, adjust (+/- qty_delta), or paginated list_movements. Pass idempotency_key on adjust to make retries safe.",
        _obj({
            "action": {
                "type": "string",
                "enum": [
                    "add_batch", "update_batch", "add_cut", "update_cut",
                    "archive_cut", "split_cut", "adjust", "list_movements",
                ],
            },
            "material_id": {"type": "string", "description": "Material ID"},
            "batch_id": {"type": "string", "description": "Batch ID (from get_material)"},
            "cut_id": {"type": "string", "description": "Cut ID (for update_cut/archive_cut/split_cut)"},
            "project_id": {"type": "string", "description": "Filter for list_movements"},
            "qty": {"type": "number", "description": "Batch quantity (add_batch)"},
            "qty_delta": {"type": "number", "description": "Signed adjustment delta (adjust)"},
            "unit": {"type": "string", "enum": UNITS},
            "unit_cost": _nullable({"type": "number", "description": "Cost per unit; null clears on update_batch"}),
            "currency": {"type": "string"},
            "supplier": _nullable({"type": "string"}),
            "purchased_at": {"type": "string", "description": "ISO date YYYY-MM-DD"},
            "comment": _nullable({"type": "string"}),
            "idempotency_key": {"type": "string", "description": "Optional key to deduplicate adjust retries"},
            "cuts": {"type": "array", "items": {"type": "object"}, "description": "Cuts for add_batch"},
            "length_mm": {"type": "integer", "description": "Cut length in mm (2000 = 2 m)"},
            "remaining_length_mm": {"type": "integer", "description": "Remaining cut length in mm (update_cut)"},
            "width_mm": {"type": "integer", "description": "Cut width in mm"},
            "new_length_mm": {"type": "integer", "description": "Split piece length in mm"},
            "is_irregular": {"type": "boolean"},
            "description": _nullable({"type": "string"}),
            "media_id": _nullable({"type": "string", "description": "Optional cut photo media ID; null clears"}),
            "status": {"type": "string", "enum": ["active", "consumed", "archived"], "description": "Cut status for update_cut"},
            "page": {"type": "integer", "default": 1, "description": "Page for list_movements"},
            "page_size": {"type": "integer", "default": 40, "description": "Page size for list_movements"},
        }, ["action"]),
        WRITE,
    ),
    _tool(
        "manage_reservations",
        "List (paginated), create, or release stock reservations tying materials to projects.",
        _obj({
            "action": {"type": "string", "enum": ["list", "create", "release"]},
            "reservation_id": {"type": "string", "description": "Required for release"},
            "project_id": {"type": "string"},
            "material_id": {"type": "string"},
            "batch_id": {"type": "string"},
            "cut_id": {"type": "string"},
            "project_material_id": {"type": "string"},
            "qty": {"type": "number"},
            "unit": {"type": "string", "enum": UNITS},
            "status": {"type": "string", "enum": RESERVATION_STATUSES, "description": "Filter for list"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }, ["action"]),
        DESTRUCT,
    ),

    # ---- Projects, BOM, costing, expenses, journal ----
    _tool(
        "list_projects",
        "List sewing projects (in_progress sorted first) with search, status, archive, and pagination.",
        _obj({
            "q": {"type": "string", "description": "Search by name"},
            "status": {"type": "string", "enum": PROJECT_STATUSES},
            "archived": {"type": "boolean"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }),
        READ,
    ),
    _tool(
        "get_project",
        "Get full project details (BOM materials, reservations, consumptions, expenses, patterns, journal, linked orders) plus live cost breakdown.",
        _obj({"project_id": {"type": "string", "description": "Project ID (from list_projects)"}}, ["project_id"]),
        READ,
    ),
    _tool(
        "create_project",
        "Create a new sewing project. Default status is idea; hourly_rate inherits from workshop settings if omitted.",
        _obj({
            "name": {"type": "string"},
            "project_type": {"type": "string", "description": "e.g. Платье, Брюки, Пальто"},
            "size": {"type": "string"},
            "description": {"type": "string"},
            "status": {"type": "string", "enum": PROJECT_STATUSES},
            "planned_deadline": {"type": "string", "description": "ISO date YYYY-MM-DD"},
            "tags": {"type": "array", "items": {"type": "string"}},
            "notes": {"type": "string"},
            "hourly_rate": {"type": "number"},
            "planned_duration_seconds": {"type": "integer", "description": "Planned time in seconds"},
            "primary_media_id": {"type": "string"},
        }, ["name"]),
        WRITE,
    ),
    _tool(
        "update_project",
        "Update a project's fields or status, move it to trash (archived=true, reversible via archived=false or manage_trash), or duplicate it (duplicate=true). Pass null to clear planned_deadline, hourly_rate, planned_duration_seconds, primary_media_id, or text notes.",
        _obj({
            "project_id": {"type": "string", "description": "Project ID (from list_projects)"},
            "duplicate": {"type": "boolean", "default": False, "description": "When true, creates a copy instead of patching"},
            "name": {"type": "string"},
            "project_type": _nullable({"type": "string"}),
            "size": _nullable({"type": "string"}),
            "description": _nullable({"type": "string"}),
            "status": {"type": "string", "enum": PROJECT_STATUSES},
            "planned_deadline": _nullable({"type": "string", "description": "ISO date YYYY-MM-DD; null clears"}),
            "tags": _nullable({"type": "array", "items": {"type": "string"}}),
            "notes": _nullable({"type": "string"}),
            "hourly_rate": _nullable({"type": "number"}),
            "planned_duration_seconds": _nullable({"type": "integer"}),
            "primary_media_id": _nullable({"type": "string"}),
            "archived": {"type": "boolean"},
        }, ["project_id"]),
        UPDATE,
    ),
    _tool(
        "complete_project",
        "Mark a project as completed and optionally record final material consumptions in the same call. Each consumption accepts idempotency_key for safe retries.",
        _obj({
            "project_id": {"type": "string", "description": "Project ID"},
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
                        "unit": {"type": "string", "enum": UNITS},
                        "idempotency_key": {"type": "string"},
                    },
                    "required": ["material_id", "actual_qty"],
                },
            },
        }, ["project_id"]),
        WRITE,
    ),
    _tool(
        "manage_project_materials",
        "Manage a project's BOM rows, reservations, consumptions, and linked sewing patterns. Pass idempotency_key on add_consumption for safe retries.",
        _obj({
            "action": {
                "type": "string",
                "enum": [
                    "add_material", "update_material", "remove_material", "reserve",
                    "add_consumption", "list_consumptions", "link_pattern",
                    "update_pattern_share", "unlink_pattern",
                ],
            },
            "project_id": {"type": "string"},
            "pm_id": {"type": "string", "description": "BOM row ID (from get_project)"},
            "material_id": {"type": "string"},
            "batch_id": {"type": "string"},
            "cut_id": {"type": "string"},
            "temp_name": _nullable({"type": "string", "description": "Placeholder name when material_id is unset"}),
            "planned_qty": {"type": "number"},
            "qty": {"type": "number", "description": "Quantity for reserve"},
            "actual_qty": {"type": "number", "description": "Consumed quantity (add_consumption)"},
            "waste_qty": {"type": "number", "description": "Scrap/waste quantity (add_consumption)"},
            "unit": {"type": "string", "enum": UNITS},
            "planned_unit_cost": _nullable({"type": "number"}),
            "comment": _nullable({"type": "string"}),
            "idempotency_key": {"type": "string", "description": "Optional deduplication key for add_consumption"},
            "pattern_id": {"type": "string", "description": "For link_pattern"},
            "link_id": {"type": "string", "description": "Project-pattern link ID (from get_project)"},
            "cost_share": {"type": "number", "description": "Amount of money charged to this project for the pattern (not a fraction)"},
        }, ["action", "project_id"]),
        DESTRUCT,
    ),
    _tool(
        "manage_project_expenses",
        "Add, update, or delete an extra expense line (e.g. zipper, dry cleaning, shipping) on a project. Refreshes completed project cost snapshot automatically.",
        _obj({
            "action": {"type": "string", "enum": ["add", "update", "delete"]},
            "project_id": {"type": "string"},
            "expense_id": {"type": "string", "description": "Required for update/delete (from get_project)"},
            "name": {"type": "string"},
            "amount": {"type": "number"},
            "currency": {"type": "string"},
            "comment": _nullable({"type": "string"}),
        }, ["action", "project_id"]),
        DESTRUCT,
    ),
    _tool(
        "manage_project_journal",
        "List, add, update, or delete diary/progress entries on a project. Stage accepts stage_id or case-insensitive stage_name (pass stage_id=null on update to clear).",
        _obj({
            "action": {"type": "string", "enum": ["list", "add", "update", "delete"]},
            "project_id": {"type": "string"},
            "entry_id": {"type": "string", "description": "Required for update/delete"},
            "text": _nullable({"type": "string"}),
            "kind": {"type": "string", "default": "note"},
            "media_ids": _nullable({"type": "array", "items": {"type": "string"}}),
            "stage_id": _nullable({"type": "string"}),
            "stage_name": {"type": "string", "description": "Case-insensitive work stage name"},
        }, ["action", "project_id"]),
        DESTRUCT,
    ),

    # ---- Orders & clients ----
    _tool(
        "list_orders",
        "List client orders with search, status, special filters (overdue, due_soon = next 3 days, unplanned, unlinked, debt = balance_due > 0), archive, and sorting.",
        _obj({
            "q": {"type": "string", "description": "Search client name, contact, or description"},
            "status": {"type": "string", "enum": ORDER_STATUSES},
            "filter": {"type": "string", "enum": ORDER_FILTERS, "description": "due_soon (today..+3d) and debt (balance_due > 0) filter active orders"},
            "archived": {"type": "boolean"},
            "sort": {"type": "string", "enum": ORDER_SORTS, "default": "created_desc"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }),
        READ,
    ),
    _tool(
        "get_order",
        "Fetch full details of a single client order including linked projects, prepayment, balance_due, and profit.",
        _obj({"order_id": {"type": "string", "description": "Order ID (from list_orders)"}}, ["order_id"]),
        READ,
    ),
    _tool(
        "manage_order",
        "Create, update (supports add_payment to increment prepayment safely), set_current_project, or delete/archive an order. Pass null to clear optional fields like deadline, total_price, client_id, or notes.",
        _obj({
            "action": {"type": "string", "enum": ["create", "update", "set_current_project", "delete"]},
            "order_id": {"type": "string", "description": "Required for update/set_current_project/delete"},
            "client_id": _nullable({"type": "string"}),
            "client_name": {"type": "string"},
            "contact": _nullable({"type": "string"}),
            "description": _nullable({"type": "string"}),
            "project_id": _nullable({"type": "string"}),
            "project_ids": {"type": "array", "items": {"type": "string"}},
            "current_project_id": _nullable({"type": "string"}),
            "status": {"type": "string", "enum": ORDER_STATUSES},
            "deadline": _nullable({"type": "string", "description": "ISO date YYYY-MM-DD; null clears"}),
            "total_price": _nullable({"type": "number"}),
            "prepayment": _nullable({"type": "number"}),
            "quantity": {"type": "integer", "description": "Number of items, total_price is for all of them"},
            "address": _nullable({"type": "string"}),
            "assignee": _nullable({"type": "string", "description": "Who sews the order"}),
            "assignee_rate": _nullable({"type": "number", "description": "Piecework pay per item, counted as an expense"}),
            "windows": {"type": "array", "description": "Window sizes in cm for curtain orders; replaces the whole list", "items": {
                "type": "object", "properties": {"name": {"type": "string"}, "width": {"type": "number"}, "height": {"type": "number"}}}},
            "project_prices": {"type": "object", "description": "Price of each linked project for all its pieces: {project_id: price or null}"},
            "project_quantities": {"type": "object", "description": "Pieces of each linked project: {project_id: integer or null}"},
            "add_payment": {"type": "number", "description": "On update, adds this amount to current prepayment"},
            "currency": {"type": "string"},
            "notes": _nullable({"type": "string"}),
            "archived": {"type": "boolean"},
        }, ["action"]),
        DESTRUCT,
    ),
    _tool(
        "list_clients",
        "List or search studio clients with pagination.",
        _obj({
            "q": {"type": "string", "description": "Search name or contact"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }),
        READ,
    ),
    _tool(
        "get_client",
        "Fetch full client card including measurements dictionary and order history.",
        _obj({"client_id": {"type": "string", "description": "Client ID (from list_clients)"}}, ["client_id"]),
        READ,
    ),
    _tool(
        "manage_client",
        "Create, resolve (find or create by name+contact), update, or delete/archive a client. On update, measurements are merged by default (merge_measurements=true); pass null for a measurement key to remove it, or merge_measurements=false to replace all.",
        _obj({
            "action": {"type": "string", "enum": ["create", "resolve", "update", "delete"]},
            "client_id": {"type": "string", "description": "Required for update/delete"},
            "name": {"type": "string"},
            "contact": _nullable({"type": "string"}),
            "measurements": _nullable({"type": "object", "description": "Body measurements dict (null clears all; null key removes that key)"}),
            "merge_measurements": {"type": "boolean", "default": True, "description": "Merge measurements with existing dict on update"},
            "notes": _nullable({"type": "string"}),
            "archived": {"type": "boolean"},
        }, ["action"]),
        DESTRUCT,
    ),

    # ---- Patterns ----
    _tool(
        "list_patterns",
        "List sewing patterns (paginated) or fetch a single pattern card when pattern_id is given.",
        _obj({
            "pattern_id": {"type": "string", "description": "Optional single pattern ID"},
            "q": {"type": "string", "description": "Search name/author"},
            "project_type": {"type": "string"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }),
        READ,
    ),
    _tool(
        "manage_pattern",
        "Create, partially update (pass null to clear optional fields), convert to a sewing project (to_project), or delete a pattern. recommended_width_mm is in millimeters (1500 = 150 cm).",
        _obj({
            "action": {"type": "string", "enum": ["create", "update", "to_project", "delete"]},
            "pattern_id": {"type": "string", "description": "Required for update/to_project/delete"},
            "name": {"type": "string"},
            "project_type": _nullable({"type": "string"}),
            "author": _nullable({"type": "string"}),
            "sizes": _nullable({"type": "string"}),
            "size": {"type": "string", "description": "Target size for to_project"},
            "purchase_cost": _nullable({"type": "number"}),
            "recommended_usage": _nullable({"type": "string"}),
            "recommended_width_mm": _nullable({"type": "integer", "description": "Width in mm (1500 = 150 cm)"}),
            "recommended_materials": _nullable({"type": "string"}),
            "url": _nullable({"type": "string"}),
            "instructions": _nullable({"type": "string"}),
            "notes": _nullable({"type": "string"}),
            "primary_media_id": _nullable({"type": "string"}),
            "pdf_media_id": _nullable({"type": "string"}),
            "material_id": {"type": "string", "description": "Initial material for to_project"},
            "planned_qty": {"type": "number", "description": "Planned quantity for to_project"},
            "cost_share": {"type": "number", "description": "Amount of money charged to the project for the pattern (to_project)"},
        }, ["action"]),
        DESTRUCT,
    ),

    # ---- Collections (ideas/boards) & Pinterest ----
    _tool(
        "list_collections",
        "Browse idea boards (paginated), unified pin feed (paginated), or a single board's contents (board_detail requires collection_id).",
        _obj({
            "mode": {"type": "string", "enum": ["boards", "feed", "board_detail"], "default": "boards"},
            "collection_id": {"type": "string", "description": "Required for board_detail; optional filter for feed"},
            "q": {"type": "string"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 60},
        }),
        READ,
    ),
    _tool(
        "manage_collection",
        "Manage idea boards and items: create/update/delete board, add/update/delete/reorder/move items, or convert a board/item into a sewing project.",
        _obj({
            "action": {
                "type": "string",
                "enum": [
                    "create_board", "update_board", "delete_board", "add_item", "update_item",
                    "delete_item", "reorder_items", "move_item", "move_items",
                    "board_to_project", "item_to_project",
                ],
            },
            "collection_id": {"type": "string"},
            "target_collection_id": {"type": "string", "description": "Destination board ID for move_item/move_items"},
            "item_id": {"type": "string"},
            "item_ids": {"type": "array", "items": {"type": "string"}, "description": "Item IDs for reorder_items or move_items"},
            "name": {"type": "string"},
            "new_name": {"type": "string", "description": "New board name when moving to a fresh board"},
            "description": _nullable({"type": "string"}),
            "tags": _nullable({"type": "array", "items": {"type": "string"}}),
            "cover_media_id": _nullable({"type": "string"}),
            "archived": {"type": "boolean"},
            "kind": {"type": "string", "enum": COLLECTION_ITEM_KINDS, "description": "Item kind for add_item"},
            "ref_id": {"type": "string", "description": "Referenced material/project/pattern ID"},
            "media_id": _nullable({"type": "string"}),
            "url": _nullable({"type": "string"}),
            "title": _nullable({"type": "string"}),
            "text": _nullable({"type": "string"}),
            "sort_order": {"type": "integer"},
        }, ["action"]),
        DESTRUCT,
    ),
    _tool(
        "manage_pinterest",
        "Inspect and manage Pinterest integration and board sync links (supports public boards without login and OAuth boards). Set background=true on sync_link/sync_all for non-blocking sync.",
        _obj({
            "action": {
                "type": "string",
                "enum": [
                    "status", "list_boards", "link_board", "link_public_board",
                    "update_link", "delete_link", "sync_link", "sync_all", "disconnect",
                ],
            },
            "link_id": {"type": "string", "description": "Link ID (from status)"},
            "board_id": {"type": "string"},
            "board_name": {"type": "string"},
            "board_privacy": {"type": "string"},
            "board_url": {"type": "string"},
            "url": {"type": "string", "description": "Public board URL for link_public_board"},
            "collection_name": {"type": "string"},
            "auto_sync": {"type": "boolean"},
            "limit": {"type": "integer", "description": "Max pins to import during sync_link"},
            "force": {"type": "boolean", "description": "Bypass 10-minute cooldown on sync_all"},
            "background": {"type": "boolean", "default": False, "description": "Run sync asynchronously in background"},
        }, ["action"]),
        DESTRUCT,
    ),

    # ---- Shopping, trash, media, exports ----
    _tool(
        "get_shopping_list",
        "Return auto-calculated material deficits for active projects plus manual shopping list items.",
        _obj({}),
        READ,
    ),
    _tool(
        "manage_shopping",
        "Add, partially update (pass null to clear optional fields), delete, or purchase a manual shopping item or calculated deficit (creates batch/stock and optionally reserves for project).",
        _obj({
            "action": {"type": "string", "enum": ["add", "update", "delete", "purchase_item", "purchase_deficit"]},
            "item_id": {"type": "string", "description": "Shopping item ID (from get_shopping_list)"},
            "name": {"type": "string"},
            "material_id": _nullable({"type": "string"}),
            "material_type": {"type": "string", "enum": MATERIAL_TYPES},
            "category_id": {"type": "string"},
            "project_id": _nullable({"type": "string"}),
            "qty": _nullable({"type": "number"}),
            "unit": {"type": "string", "enum": UNITS},
            "estimated_cost": _nullable({"type": "number"}),
            "unit_cost": {"type": "number", "description": "Actual unit cost on purchase"},
            "reserve_for_project": {"type": "boolean"},
            "width_mm": {"type": "integer", "description": "Width in mm (1500 = 150 cm)"},
            "store": _nullable({"type": "string"}),
            "url": _nullable({"type": "string"}),
        }, ["action"]),
        DESTRUCT,
    ),
    _tool(
        "manage_trash",
        "List (paginated, with counts), restore, permanently delete (purge), or empty soft-deleted items. Always ask the user to confirm before calling purge or empty.",
        _obj({
            "action": {"type": "string", "enum": ["list", "restore", "purge", "empty"]},
            "kind": {"type": "string", "enum": TRASH_KINDS, "description": "Optional filter for list; required for restore/purge"},
            "item_id": {"type": "string", "description": "Required for restore/purge (from list)"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }, ["action"]),
        DESTRUCT,
    ),
    _tool(
        "manage_media",
        "List media files (paginated), view an image as an MCP image block, upload a base64 file (attaches via owner_type+owner_id and sets primary if empty or replace_primary=true), reorder, or delete.",
        _obj({
            "action": {"type": "string", "enum": ["list", "view", "upload", "reorder", "delete"]},
            "media_id": {"type": "string", "description": "Media ID (for view/delete)"},
            "owner_type": {"type": "string", "enum": MEDIA_OWNER_TYPES, "description": "Filter for list or attach target for upload"},
            "owner_id": {"type": "string", "description": "Entity ID matching owner_type"},
            "include_archived": {"type": "boolean", "default": False},
            "variant": {"type": "string", "enum": ["thumb", "full"], "default": "thumb", "description": "Image resolution for view"},
            "filename": {"type": "string", "description": "Original filename for upload"},
            "mime_type": {"type": "string", "description": "MIME type for upload (e.g. image/png)"},
            "content_base64": {"type": "string", "description": "Raw base64 or data URI for upload"},
            "replace_primary": {"type": "boolean", "default": False, "description": "Replace existing primary photo on upload"},
            "ids": {"type": "array", "items": {"type": "string"}, "description": "Ordered media IDs for reorder"},
            "page": {"type": "integer", "default": 1},
            "page_size": {"type": "integer", "default": 40},
        }, ["action"]),
        DESTRUCT,
    ),
    _tool(
        "export_data",
        "Export workshop tables as CSV (materials_csv, stock_movements_csv, projects_csv) or inspect database/media backup_status.",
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
        "description": "Combined snapshot: profile, settings, active timer, orders, active projects, work stages, month analytics, shopping deficits.",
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
                            "Сделай короткую утреннюю сводку по мастерской Лапка. "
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
