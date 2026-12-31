import io

from PIL import Image


def _make_image_bytes(size: tuple[int, int], fmt: str = "JPEG", color=(120, 150, 110)) -> bytes:
    img = Image.new("RGB", size, color)
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


def test_upload_downscales_oversized_image_and_preserves_cache_headers(auth_client):
    raw = _make_image_bytes((3200, 2400), fmt="JPEG")
    res = auth_client.post(
        "/api/v1/media/upload",
        files={"file": ("big.jpg", raw, "image/jpeg")},
    )
    assert res.status_code == 200, res.text
    asset = res.json()
    assert asset["width"] == 1920
    assert asset["height"] == 1440
    assert asset["mime"] == "image/webp"

    full = auth_client.get(f"/api/v1/media/{asset['id']}/content")
    assert full.status_code == 200
    assert full.headers["content-type"] == "image/webp"
    assert full.headers["cache-control"] == "private, max-age=31536000, immutable"
    with Image.open(io.BytesIO(full.content)) as full_img:
        assert full_img.size == (1920, 1440)

    thumb = auth_client.get(f"/api/v1/media/{asset['id']}/content?variant=thumb")
    assert thumb.status_code == 200
    assert thumb.headers["cache-control"] == "private, max-age=31536000, immutable"
    with Image.open(io.BytesIO(thumb.content)) as thumb_img:
        assert thumb_img.size == (720, 540)


def test_upload_does_not_upscale_small_image(auth_client):
    raw = _make_image_bytes((800, 600), fmt="PNG")
    res = auth_client.post(
        "/api/v1/media/upload",
        files={"file": ("small.png", raw, "image/png")},
    )
    assert res.status_code == 200, res.text
    asset = res.json()
    assert asset["width"] == 800
    assert asset["height"] == 600

    full = auth_client.get(f"/api/v1/media/{asset['id']}/content")
    assert full.status_code == 200
    with Image.open(io.BytesIO(full.content)) as full_img:
        assert full_img.size == (800, 600)


def test_analytics_custom_period_validation_and_ordering(auth_client):
    bad = auth_client.get("/api/v1/analytics?period=custom&from=bad-date&to=bad-date")
    assert bad.status_code == 400, bad.text
    assert bad.json()["error"]["code"] == "invalid_period"

    ok = auth_client.get("/api/v1/analytics?period=custom&from=2026-01-01&to=2026-12-31")
    assert ok.status_code == 200, ok.text

    swapped = auth_client.get("/api/v1/analytics?period=custom&from=2026-12-31&to=2026-01-01")
    assert swapped.status_code == 200, swapped.text


def test_patch_material_preserves_omitted_width_and_allows_explicit_null(auth_client):
    created = auth_client.post("/api/v1/materials/quick", json={
        "name": "Лён тест ширины",
        "material_type": "fabric",
        "unit": "m",
        "qty": 3,
        "unit_cost": 4000,
        "width_mm": 1480,
    })
    assert created.status_code == 200, created.text
    mid = created.json()["id"]
    assert created.json()["width_mm"] == 1480

    patched = auth_client.patch(f"/api/v1/materials/{mid}", json={
        "name": "Лён тест ширины",
        "composition": "100% лён",
    })
    assert patched.status_code == 200, patched.text
    assert patched.json()["composition"] == "100% лён"
    assert patched.json()["width_mm"] == 1480

    cleared = auth_client.patch(f"/api/v1/materials/{mid}", json={
        "name": "Лён тест ширины",
        "width_mm": None,
    })
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["width_mm"] is None


def test_project_detail_exposes_max_free_piece_and_analytics_exposes_overdue_summary(auth_client):
    mat = auth_client.post("/api/v1/materials/quick", json={
        "name": "Лён кусками",
        "material_type": "fabric",
        "unit": "m",
        "qty": 4,
        "unit_cost": 4200,
        "width_mm": 1500,
    }).json()
    auth_client.post(f"/api/v1/materials/{mat['id']}/batches", json={
        "qty": 2,
        "unit": "m",
        "unit_cost": 4500,
        "cuts": [{"length_mm": 2000, "width_mm": 1500}],
    })
    proj = auth_client.post("/api/v1/projects", json={"name": "Сарафан", "project_type": "Платье"}).json()
    auth_client.post(f"/api/v1/projects/{proj['id']}/materials", json={
        "material_id": mat["id"],
        "planned_qty": 2.5,
        "unit": "m",
    })
    detail = auth_client.get(f"/api/v1/projects/{proj['id']}")
    assert detail.status_code == 200, detail.text
    pm = detail.json()["materials"][0]
    assert pm["max_free_piece"] == 4.0
    assert pm["pieces_count"] == 2

    ord_res = auth_client.post("/api/v1/orders", json={
        "client_name": "Просроченный клиент",
        "status": "confirmed",
        "deadline": "2020-01-01T12:00:00Z",
        "total_price": 30000,
        "prepayment": 5000,
    })
    assert ord_res.status_code == 200, ord_res.text

    analytics = auth_client.get("/api/v1/analytics?period=month")
    assert analytics.status_code == 200, analytics.text
    overdue = analytics.json()["orders"]["overdue_orders_summary"]
    assert any(
        item["client_name"] == "Просроченный клиент"
        and item["balance_due"] == 25000.0
        and item["deadline"] is not None
        for item in overdue
    )


def test_backup_status_includes_schedule_and_order_flags_missing_planned_hours(auth_client):
    bs = auth_client.get("/api/v1/backup/status")
    assert bs.status_code == 200, bs.text
    bs_data = bs.json()
    assert bs_data["auto_backup_interval_hours"] >= 1
    assert bs_data["auto_backup_includes"] == ["database", "media"]

    proj = auth_client.post("/api/v1/projects", json={
        "name": "Юбка миди",
        "project_type": "Юбка",
        "hourly_rate": 3000,
    }).json()
    exp_res = auth_client.post(f"/api/v1/projects/{proj['id']}/expenses", json={
        "name": "Молния",
        "amount": 500,
    })
    assert exp_res.status_code == 200, exp_res.text
    ord_res = auth_client.post("/api/v1/orders", json={
        "client_name": "Клиент план часов",
        "status": "in_work",
        "total_price": 20000,
        "project_ids": [proj["id"]],
    })
    assert ord_res.status_code == 200, ord_res.text
    ord_id = ord_res.json()["id"]

    orders_before = auth_client.get("/api/v1/orders?page_size=50").json()["items"]
    target_before = next(o for o in orders_before if o["id"] == ord_id)
    assert target_before["planned_labor_is_actual_only"] is True
    analytics_before = auth_client.get("/api/v1/analytics?period=month")
    assert analytics_before.status_code == 200, analytics_before.text
    orders_analytics_before = analytics_before.json()["orders"]
    assert orders_analytics_before["planned_profit_missing_hours"] is True
    assert "planned_profit_missing_hours_project_id" in orders_analytics_before
    pid_before = orders_analytics_before["planned_profit_missing_hours_project_id"]
    if pid_before is not None:
        assert isinstance(pid_before, str) and len(pid_before) > 0

    patch_proj = auth_client.patch(f"/api/v1/projects/{proj['id']}", json={
        "planned_duration_seconds": 7200,
    })
    assert patch_proj.status_code == 200, patch_proj.text

    orders_after = auth_client.get("/api/v1/orders?page_size=50").json()["items"]
    target_after = next(o for o in orders_after if o["id"] == ord_id)
    assert target_after["planned_labor_is_actual_only"] is False
    analytics_empty = auth_client.get("/api/v1/analytics?period=custom&from=2020-01-01&to=2020-01-02")
    assert analytics_empty.status_code == 200, analytics_empty.text
    assert analytics_empty.json()["orders"]["planned_profit_missing_hours"] is False
    assert analytics_empty.json()["orders"]["planned_profit_missing_hours_project_id"] is None


def test_old_photo_gets_a_sharp_thumbnail_on_first_request(auth_client):
    from app.core.config import get_settings

    raw = _make_image_bytes((3200, 2400))
    asset = auth_client.post("/api/v1/media/upload", files={"file": ("big.jpg", raw, "image/jpeg")}).json()
    thumb = next(get_settings().media_dir.glob(f"*/{asset['filename'].removesuffix('.webp')}_thumb*"))
    thumb.unlink()

    res = auth_client.get(f"/api/v1/media/{asset['id']}/content?v=2&variant=thumb")
    assert res.status_code == 200
    with Image.open(io.BytesIO(res.content)) as img:
        assert img.size == (720, 540)
    assert thumb.exists()
    assert not list(thumb.parent.glob("*.tmp"))
