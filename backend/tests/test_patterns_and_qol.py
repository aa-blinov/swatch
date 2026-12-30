import io

from PIL import Image


def _make_png_bytes(color=(120, 160, 130)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (120, 160), color).save(buf, format="PNG")
    return buf.getvalue()


def _make_pdf_bytes(label: bytes = b"pattern-v1") -> bytes:
    return b"%PDF-1.4\n%" + label + b"\n%%EOF\n"


def test_pattern_dual_media_replace_and_detail_matching(auth_client):
    # Create fabrics: one single piece 14.0m wide 1500mm, one split 2x7.0m = 14.0m, one too small 5.0m
    m_single = auth_client.post("/api/v1/materials/quick", json={
        "name": "Лён цельный 14м",
        "material_type": "fabric",
        "unit": "m",
        "qty": 14.0,
        "unit_cost": 4200,
        "width_mm": 1500,
        "cuts": [{"length_mm": 14000, "width_mm": 1500}],
    }).json()
    m_split = auth_client.post("/api/v1/materials/quick", json={
        "name": "Вискоза кусками 14м",
        "material_type": "fabric",
        "unit": "m",
        "qty": 14.0,
        "unit_cost": 3100,
        "width_mm": 1400,
        "cuts": [
            {"length_mm": 7000, "width_mm": 1400},
            {"length_mm": 7000, "width_mm": 1400},
        ],
    }).json()
    m_small = auth_client.post("/api/v1/materials/quick", json={
        "name": "Хлопок остаток 5м",
        "material_type": "fabric",
        "unit": "m",
        "qty": 5.0,
        "unit_cost": 2000,
        "width_mm": 1400,
        "cuts": [{"length_mm": 5000, "width_mm": 1400}],
    }).json()

    pat = auth_client.post("/api/v1/patterns", json={
        "name": "Платье-рубашка Софи",
        "project_type": "Платье",
        "sizes": "42–48",
        "recommended_usage": "10,0–12,2 м",
        "recommended_width_mm": 1450,
        "purchase_cost": 1500,
        "url": "https://example.com/pattern",
        "notes": "Припуски 1,5 см",
    }).json()
    assert pat["parsed_usage_m"] == 12.2

    # Upload cover PNG + PDF simultaneously
    up_img1 = auth_client.post(
        f"/api/v1/media/upload?owner_type=pattern&owner_id={pat['id']}",
        files={"file": ("cover1.png", _make_png_bytes((100, 140, 110)), "image/png")},
    )
    assert up_img1.status_code == 200, up_img1.text
    img1_id = up_img1.json()["id"]

    up_pdf1 = auth_client.post(
        f"/api/v1/media/upload?owner_type=pattern&owner_id={pat['id']}",
        files={"file": ("sofi-v1.pdf", _make_pdf_bytes(b"v1"), "application/pdf")},
    )
    assert up_pdf1.status_code == 200, up_pdf1.text
    pdf1_id = up_pdf1.json()["id"]

    detail1 = auth_client.get(f"/api/v1/patterns/{pat['id']}").json()
    assert detail1["primary_media_id"] == img1_id
    assert detail1["pdf_media_id"] == pdf1_id
    assert detail1["primary_media_url"]
    assert detail1["pdf_media_url"]
    assert detail1["pdf_original_name"] == "sofi-v1.pdf"

    # Replace BOTH cover PNG and PDF on edit (regression check for old `if not primary_media_id` bug)
    up_img2 = auth_client.post(
        f"/api/v1/media/upload?owner_type=pattern&owner_id={pat['id']}",
        files={"file": ("cover2.png", _make_png_bytes((180, 130, 140)), "image/png")},
    )
    assert up_img2.status_code == 200, up_img2.text
    img2_id = up_img2.json()["id"]

    up_pdf2 = auth_client.post(
        f"/api/v1/media/upload?owner_type=pattern&owner_id={pat['id']}",
        files={"file": ("sofi-v2.pdf", _make_pdf_bytes(b"v2"), "application/pdf")},
    )
    assert up_pdf2.status_code == 200, up_pdf2.text
    pdf2_id = up_pdf2.json()["id"]

    detail2 = auth_client.get(f"/api/v1/patterns/{pat['id']}").json()
    assert detail2["primary_media_id"] == img2_id
    assert detail2["pdf_media_id"] == pdf2_id
    assert detail2["pdf_original_name"] == "sofi-v2.pdf"

    # Matching materials check
    match_by_id = {m["id"]: m for m in detail2["matching_materials"]}
    assert m_single["id"] in match_by_id
    assert match_by_id[m_single["id"]]["fits_single_piece"] is True
    assert match_by_id[m_single["id"]]["fits_width"] is True
    assert m_split["id"] in match_by_id
    assert match_by_id[m_split["id"]]["fits_single_piece"] is False
    assert match_by_id[m_split["id"]]["fits_width"] is False
    assert m_small["id"] not in match_by_id

    # to-project creates project with pattern + chosen fabric + recommended qty
    p_resp = auth_client.post(f"/api/v1/patterns/{pat['id']}/to-project", json={
        "material_id": m_single["id"],
        "cost_share": 500,
    })
    assert p_resp.status_code == 200, p_resp.text
    proj = auth_client.get(f"/api/v1/projects/{p_resp.json()['id']}").json()
    assert proj["name"] == "Платье-рубашка Софи"
    assert proj["materials_count"] == 1
    assert proj["materials"][0]["planned_qty"] == 12.2
    assert len(proj["pattern_links"]) == 1
    link = proj["pattern_links"][0]
    assert link["pattern_name"] == "Платье-рубашка Софи"
    assert link["pdf_media_url"]
    assert proj["cost"]["pattern_cost_share"] == 500.0

    # Update cost share via PATCH
    patch_res = auth_client.patch(f"/api/v1/projects/{proj['id']}/patterns/{link['id']}", json={
        "cost_share": 750,
    })
    assert patch_res.status_code == 200, patch_res.text
    proj_after = auth_client.get(f"/api/v1/projects/{proj['id']}").json()
    assert proj_after["cost"]["pattern_cost_share"] == 750.0


def test_collections_pattern_support_and_dedupe(auth_client):
    pat = auth_client.post("/api/v1/patterns", json={
        "name": "Жакет Марго",
        "project_type": "Жакет",
        "sizes": "44–50",
        "recommended_usage": "2,0 м",
    }).json()
    auth_client.post(
        f"/api/v1/media/upload?owner_type=pattern&owner_id={pat['id']}",
        files={"file": ("margo.pdf", _make_pdf_bytes(b"margo"), "application/pdf")},
    )
    col = auth_client.post("/api/v1/collections", json={"name": "Осень"}).json()
    it1 = auth_client.post(f"/api/v1/collections/{col['id']}/items", json={
        "kind": "pattern",
        "ref_id": pat["id"],
        "title": pat["name"],
    }).json()
    it2 = auth_client.post(f"/api/v1/collections/{col['id']}/items", json={
        "kind": "pattern",
        "ref_id": pat["id"],
        "title": pat["name"],
    }).json()
    assert it1["id"] == it2["id"]

    col_detail = auth_client.get(f"/api/v1/collections/{col['id']}").json()
    assert len(col_detail["items"]) == 1
    assert col_detail["items"][0]["pdf_url"]

    # Whole collection -> project links pattern
    p_all_id = auth_client.post(f"/api/v1/collections/{col['id']}/to-project").json()["id"]
    p_all = auth_client.get(f"/api/v1/projects/{p_all_id}").json()
    assert len(p_all["pattern_links"]) == 1
    assert p_all["pattern_links"][0]["pattern_id"] == pat["id"]

    # Single pattern item -> project links pattern
    p_one_id = auth_client.post(f"/api/v1/collections/{col['id']}/items/{it1['id']}/to-project").json()["id"]
    p_one = auth_client.get(f"/api/v1/projects/{p_one_id}").json()
    assert p_one["name"] == "Жакет Марго"
    assert len(p_one["pattern_links"]) == 1
    assert p_one["pattern_links"][0]["pattern_id"] == pat["id"]


def test_clients_measurements_history_resolve_and_backup(auth_client):
    o1 = auth_client.post("/api/v1/orders", json={
        "client_name": "Асель Серикова",
        "contact": "+7 701 555-00-11",
        "description": "Юбка плиссе",
        "total_price": 28000,
        "prepayment": 10000,
    }).json()
    assert o1["client_id"]
    assert o1["client_has_measurements"] is False

    # Second order with same name (different case) links to same client
    o2 = auth_client.post("/api/v1/orders", json={
        "client_name": "асель серикова",
        "description": "Жилет шерстяной",
        "total_price": 32000,
        "prepayment": 32000,
    }).json()
    assert o2["client_id"] == o1["client_id"]

    cid = o1["client_id"]
    patched = auth_client.patch(f"/api/v1/clients/{cid}", json={
        "measurements": {"og": "92", "ot": "70", "ob": "98", "height": "168"},
        "notes": "Покатые плечи",
    })
    assert patched.status_code == 200, patched.text
    c_detail = patched.json()
    assert c_detail["has_measurements"] is True
    assert c_detail["orders_count"] == 2

    orders_list = auth_client.get("/api/v1/orders?page_size=100").json()["items"]
    o1_ref = next(o for o in orders_list if o["id"] == o1["id"])
    assert o1_ref["client_has_measurements"] is True

    resolved = auth_client.post("/api/v1/clients/resolve", json={
        "name": "Асель Серикова",
        "contact": "+7 701 555-00-11",
    }).json()
    assert resolved["id"] == cid
    assert resolved["orders_count"] == 2

    # Export backup and verify clients + patterns.pdf_media_id are included
    exp = auth_client.get("/api/v1/backup/export")
    assert exp.status_code == 200
    import json
    import zipfile
    zf = zipfile.ZipFile(io.BytesIO(exp.content))
    payload = json.loads(zf.read("backup.json"))
    assert "clients" in payload["tables"]
    assert any(c["id"] == cid for c in payload["tables"]["clients"])
    assert any("pdf_media_id" in p for p in payload["tables"]["patterns"])


def test_materials_max_free_piece_and_filter(auth_client):
    mat = auth_client.post("/api/v1/materials/quick", json={
        "name": "Штапель многокусковый",
        "material_type": "fabric",
        "unit": "m",
        "qty": 5.3,
        "unit_cost": 3000,
        "width_mm": 1500,
        "cuts": [
            {"length_mm": 2800, "width_mm": 1500},
            {"length_mm": 2500, "width_mm": 1500},
        ],
    }).json()
    assert mat["max_free_piece"] == 2.8
    assert mat["pieces_count"] == 2

    res_3 = auth_client.get("/api/v1/materials?min_free_piece=3.0&page_size=100").json()["items"]
    assert not any(m["id"] == mat["id"] for m in res_3)

    res_25 = auth_client.get("/api/v1/materials?min_free_piece=2.5&page_size=100").json()["items"]
    assert any(m["id"] == mat["id"] for m in res_25)

    # Reserve 1.0m on the 2.8m cut -> remaining 1.8m on cut 1, max free piece drops to 2.5m
    cut_28 = next(c for c in mat["cuts"] if c["remaining_length_mm"] == 2800)
    proj = auth_client.post("/api/v1/projects", json={"name": "Тест резерва"}).json()
    auth_client.post("/api/v1/reservations", json={
        "project_id": proj["id"],
        "material_id": mat["id"],
        "cut_id": cut_28["id"],
        "qty": 1.0,
        "unit": "m",
    })
    mat_after = auth_client.get(f"/api/v1/materials/{mat['id']}").json()
    assert mat_after["max_free_piece"] == 2.5
    assert mat_after["free_qty"] == 4.3
