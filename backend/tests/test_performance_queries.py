from sqlalchemy import event

from app.database.session import engine


def test_list_and_detail_endpoints_avoid_n_plus_one(auth_client):
    mat_ids = []
    for i in range(30):
        res = auth_client.post("/api/v1/materials/quick", json={
            "name": f"Ткань #{i}",
            "material_type": "fabric",
            "unit": "m",
            "qty": 5.0,
            "unit_cost": 3500 + i * 10,
            "width_mm": 1500,
        })
        assert res.status_code == 200, res.text
        mid = res.json()["id"]
        mat_ids.append(mid)
        if i < 10:
            r2 = auth_client.post(f"/api/v1/materials/{mid}/batches", json={
                "qty": 3.0,
                "unit": "m",
                "unit_cost": 4100,
            })
            assert r2.status_code == 200, r2.text

    proj_ids = []
    for i in range(10):
        res = auth_client.post("/api/v1/projects", json={
            "name": f"Изделие #{i}",
            "status": "in_progress",
            "planned_duration_seconds": 7200,
            "hourly_rate": 3000,
        })
        assert res.status_code == 200, res.text
        pid = res.json()["id"]
        proj_ids.append(pid)
        for j in range(4):
            mid = mat_ids[(i * 3 + j) % len(mat_ids)]
            pm = auth_client.post(f"/api/v1/projects/{pid}/materials", json={
                "material_id": mid,
                "planned_qty": 1.5,
                "unit": "m",
            })
            assert pm.status_code == 200, pm.text
            resv = auth_client.post("/api/v1/reservations", json={
                "project_id": pid,
                "material_id": mid,
                "project_material_id": pm.json()["id"],
                "qty": 1.0,
                "unit": "m",
            })
            assert resv.status_code == 200, resv.text
        for j in range(3):
            s = auth_client.post("/api/v1/work-sessions/manual", json={
                "project_id": pid,
                "duration_seconds": 2700,
                "stage_name": f"этап {j}",
            })
            assert s.status_code == 200, s.text

    for i in range(8):
        o = auth_client.post("/api/v1/orders", json={
            "client_name": f"Клиент #{i}",
            "total_price": 45000,
            "prepayment": 15000,
            "project_ids": [proj_ids[i]],
        })
        assert o.status_code == 200, o.text

    col_ids = []
    for i in range(6):
        c = auth_client.post("/api/v1/collections", json={"name": f"Идея #{i}"})
        assert c.status_code == 200, c.text
        cid = c.json()["id"]
        col_ids.append(cid)
        for j in range(6):
            it = auth_client.post(f"/api/v1/collections/{cid}/items", json={
                "kind": "material",
                "ref_id": mat_ids[(i * 4 + j) % len(mat_ids)],
                "title": f"Ткань {j}",
            })
            assert it.status_code == 200, it.text

    # Add a deficit case (proj_ids[0] needs 12m of mat_ids[29], only 5m on stock)
    pm_def = auth_client.post(f"/api/v1/projects/{proj_ids[0]}/materials", json={
        "material_id": mat_ids[29],
        "planned_qty": 12.0,
        "unit": "m",
    })
    assert pm_def.status_code == 200, pm_def.text

    counter = {"n": 0}

    def _count(_conn, _cursor, _statement, _parameters, _context, _executemany):
        counter["n"] += 1

    event.listen(engine, "before_cursor_execute", _count)
    try:
        checks = [
            ("/api/v1/auth/me", 1),
            ("/api/v1/orders?page_size=100&sort=deadline", 16),
            ("/api/v1/shopping", 10),
            ("/api/v1/analytics?period=month", 20),
            ("/api/v1/collections", 6),
            ("/api/v1/collections/feed?page_size=60", 5),
            (f"/api/v1/collections/{col_ids[0]}", 6),
            (f"/api/v1/projects/{proj_ids[0]}", 20),
            (f"/api/v1/materials/{mat_ids[0]}", 10),
        ]
        results = {}
        for url, limit in checks:
            counter["n"] = 0
            resp = auth_client.get(url)
            assert resp.status_code == 200, (url, resp.text)
            assert counter["n"] <= limit, f"{url} executed {counter['n']} SQL queries (limit {limit})"
            results[url] = resp.json()

        # Verify numerical & payload integrity for records created by this test
        orders = results["/api/v1/orders?page_size=100&sort=deadline"]["items"]
        my_orders = [o for o in orders if o["client_name"].startswith("Клиент #")]
        assert len(my_orders) == 8
        assert all(o["balance_due"] == 30000.0 and o["planned_cost"] is not None for o in my_orders)
        assert all(o["profit"] == round(45000.0 - o["planned_cost"], 2) for o in my_orders)

        shopping = results["/api/v1/shopping"]
        assert any(d["material_id"] == mat_ids[29] and d["qty"] > 0 for d in shopping["deficit"])

        analytics = results["/api/v1/analytics?period=month"]
        assert analytics["orders"]["total"] >= 8
        assert analytics["orders"]["balance_due"] >= 240000.0

        cols = results["/api/v1/collections"]
        my_cols = [c for c in cols if c["id"] in col_ids]
        assert len(my_cols) == 6 and all(c["items_count"] == 6 for c in my_cols)
        col_detail = results[f"/api/v1/collections/{col_ids[0]}"]
        assert col_detail["items_count"] == 6 and len(col_detail["items"]) == 6

        proj_detail = results[f"/api/v1/projects/{proj_ids[0]}"]
        assert proj_detail["materials_count"] == 5
        assert proj_detail["total_work_seconds"] == 8100
        assert proj_detail["cost"]["actual_duration_seconds"] == 8100
        assert sum(1 for m in proj_detail["materials"] if m["reserved_qty"] == 1.0) == 4

        mat_detail = results[f"/api/v1/materials/{mat_ids[0]}"]
        assert len(mat_detail["batches"]) == 2
        assert mat_detail["actual_qty"] == 8.0
        assert mat_detail["min_unit_cost"] == 3500.0
        assert mat_detail["max_unit_cost"] == 4100.0
    finally:
        event.remove(engine, "before_cursor_execute", _count)
