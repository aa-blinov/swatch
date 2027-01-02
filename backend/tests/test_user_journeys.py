from datetime import UTC, datetime, timedelta


def test_collection_single_item_to_project_transfers_only_one_item(auth_client):
    m1 = auth_client.post("/api/v1/materials/quick", json={
        "name": "Лён оливковый",
        "material_type": "fabric",
        "unit": "m",
        "qty": 3.0,
        "unit_cost": 4200,
    }).json()
    m2 = auth_client.post("/api/v1/materials/quick", json={
        "name": "Шёлк белый",
        "material_type": "fabric",
        "unit": "m",
        "qty": 2.0,
        "unit_cost": 6500,
    }).json()
    col = auth_client.post("/api/v1/collections", json={"name": "Pinterest доска"}).json()
    it_pin = auth_client.post(f"/api/v1/collections/{col['id']}/items", json={
        "kind": "link",
        "url": "https://pinterest.com/pin/123456/",
        "title": "Платье-миди с запахом",
        "text": "Вдохновение из Pinterest",
    }).json()
    it_mat1 = auth_client.post(f"/api/v1/collections/{col['id']}/items", json={
        "kind": "material",
        "ref_id": m1["id"],
        "title": m1["name"],
    }).json()
    auth_client.post(f"/api/v1/collections/{col['id']}/items", json={
        "kind": "material",
        "ref_id": m2["id"],
        "title": m2["name"],
    })

    # Convert only the single Pinterest link pin
    p_pin_resp = auth_client.post(f"/api/v1/collections/{col['id']}/items/{it_pin['id']}/to-project")
    assert p_pin_resp.status_code == 200, p_pin_resp.text
    p_pin = p_pin_resp.json()
    assert p_pin["name"] == "Платье-миди с запахом"
    p_pin_detail = auth_client.get(f"/api/v1/projects/{p_pin['id']}").json()
    assert p_pin_detail["materials_count"] == 0
    assert len(p_pin_detail["journal"]) == 1
    assert "https://pinterest.com/pin/123456/" in p_pin_detail["journal"][0]["text"]

    # Convert only one material item (should NOT pull in m2 or the pin)
    p_mat_resp = auth_client.post(f"/api/v1/collections/{col['id']}/items/{it_mat1['id']}/to-project")
    assert p_mat_resp.status_code == 200, p_mat_resp.text
    p_mat = p_mat_resp.json()
    assert p_mat["name"] == "Лён оливковый"
    p_mat_detail = auth_client.get(f"/api/v1/projects/{p_mat['id']}").json()
    assert p_mat_detail["materials_count"] == 1
    assert p_mat_detail["materials"][0]["material_id"] == m1["id"]
    assert len(p_mat_detail["journal"]) == 0


def test_shopping_project_links_project_order_balance_and_order_filters(auth_client):
    mat = auth_client.post("/api/v1/materials/quick", json={
        "name": "Сатин пудровый",
        "material_type": "fabric",
        "unit": "m",
        "qty": 1.0,
        "unit_cost": 5000,
    }).json()
    proj = auth_client.post("/api/v1/projects", json={
        "name": "Блуза на пуговицах",
        "status": "in_progress",
    }).json()
    auth_client.post(f"/api/v1/projects/{proj['id']}/materials", json={
        "material_id": mat["id"],
        "planned_qty": 3.5,
        "unit": "m",
    })

    # Shopping deficit returns project_links with {id, name}
    shop = auth_client.get("/api/v1/shopping").json()
    entry = next(d for d in shop["deficit"] if d["material_id"] == mat["id"])
    assert {"id": proj["id"], "name": "Блуза на пуговицах", "qty": 3.5} in entry["project_links"]

    # Overdue order linked to proj (has cost basis -> planned)
    past = (datetime.now(UTC) - timedelta(days=3)).isoformat()
    o_overdue = auth_client.post("/api/v1/orders", json={
        "client_name": "Айгерим Тест",
        "status": "in_work",
        "deadline": past,
        "total_price": 40000,
        "prepayment": 15000,
        "project_ids": [proj["id"]],
    }).json()

    # Active order without project (unplanned & unlinked)
    future = (datetime.now(UTC) + timedelta(days=5)).isoformat()
    o_unplanned = auth_client.post("/api/v1/orders", json={
        "client_name": "Динара Тест",
        "status": "confirmed",
        "deadline": future,
        "total_price": 30000,
        "prepayment": 0,
    }).json()

    # Project detail includes order.balance_due
    p_detail = auth_client.get(f"/api/v1/projects/{proj['id']}").json()
    assert p_detail["order"]["id"] == o_overdue["id"]
    assert p_detail["order"]["balance_due"] == 25000.0

    # Filters match /analytics counts
    analytics = auth_client.get("/api/v1/analytics?period=all").json()
    overdue_items = auth_client.get("/api/v1/orders?page_size=100&filter=overdue").json()["items"]
    unplanned_items = auth_client.get("/api/v1/orders?page_size=100&filter=unplanned").json()["items"]

    assert len(overdue_items) == analytics["orders"]["overdue"]
    assert any(o["id"] == o_overdue["id"] for o in overdue_items)
    assert not any(o["id"] == o_unplanned["id"] for o in overdue_items)

    assert len(unplanned_items) == analytics["orders"]["unplanned_active_orders"]
    assert any(o["id"] == o_unplanned["id"] for o in unplanned_items)
    assert not any(o["id"] == o_overdue["id"] for o in unplanned_items)
