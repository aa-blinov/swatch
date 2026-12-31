import io

from PIL import Image

from app.core.config import get_settings


def _make_png_bytes(color=(120, 150, 130)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(buf, format="PNG")
    return buf.getvalue()


def test_soft_trash_media_expense_journal_collection_shopping(auth_client):
    # 1. Material + image soft delete -> preview works -> restore -> soft delete -> permanent purge
    mat = auth_client.post("/api/v1/materials", json={
        "name": "Ткань для теста корзины",
        "material_type": "fabric",
        "base_unit": "m",
    })
    assert mat.status_code == 200, mat.text
    mat_id = mat.json()["id"]

    up = auth_client.post(
        "/api/v1/media/upload",
        params={"owner_type": "material", "owner_id": mat_id},
        files={"file": ("swatch-test.png", _make_png_bytes(), "image/png")},
    )
    assert up.status_code == 200, up.text
    media_id = up.json()["id"]

    me = auth_client.get("/api/v1/auth/me").json()
    user_dir = get_settings().media_dir / me["id"]
    stored_file = user_dir / up.json()["filename"]
    assert stored_file.exists()

    del_media = auth_client.delete(f"/api/v1/media/{media_id}")
    assert del_media.status_code == 200, del_media.text
    # File MUST remain on disk until purged from trash
    assert stored_file.exists()

    # Hidden from material detail and primary_media_id detached
    mat_after = auth_client.get(f"/api/v1/materials/{mat_id}").json()
    assert all(x["id"] != media_id for x in mat_after["media"])
    assert mat_after["primary_media_id"] is None

    # Preview still accessible for Trash thumbnail
    preview = auth_client.get(f"/api/v1/media/{media_id}/content?variant=thumb")
    assert preview.status_code == 200

    # Visible in /api/v1/trash
    trash_res = auth_client.get("/api/v1/trash")
    assert trash_res.status_code == 200, trash_res.text
    trash_items = trash_res.json()["items"]
    assert any(it["kind"] == "media" and it["id"] == media_id for it in trash_items)

    # Restore reattaches primary_media_id
    rest_media = auth_client.post(f"/api/v1/trash/media/{media_id}/restore")
    assert rest_media.status_code == 200, rest_media.text
    mat_restored = auth_client.get(f"/api/v1/materials/{mat_id}").json()
    assert any(x["id"] == media_id for x in mat_restored["media"])
    assert mat_restored["primary_media_id"] == media_id

    # Soft delete again, then permanently purge -> disk file removed
    assert auth_client.delete(f"/api/v1/media/{media_id}").status_code == 200
    purge_media = auth_client.delete(f"/api/v1/trash/media/{media_id}")
    assert purge_media.status_code == 200, purge_media.text
    assert not stored_file.exists()

    # 2. Project expense + journal soft delete & restore
    proj = auth_client.post("/api/v1/projects", json={
        "name": "Изделие для теста корзины",
        "project_type": "Платье",
    })
    assert proj.status_code == 200, proj.text
    proj_id = proj.json()["id"]

    exp = auth_client.post(f"/api/v1/projects/{proj_id}/expenses", json={
        "name": "Подкладка для теста",
        "amount": "2500",
        "currency": "KZT",
    })
    assert exp.status_code == 200, exp.text
    exp_id = exp.json()["id"]

    cost_before = auth_client.get(f"/api/v1/projects/{proj_id}/cost").json()
    assert float(cost_before["expenses_total"]) == 2500.0

    assert auth_client.delete(f"/api/v1/projects/{proj_id}/expenses/{exp_id}").status_code == 200
    cost_deleted = auth_client.get(f"/api/v1/projects/{proj_id}/cost").json()
    assert float(cost_deleted["expenses_total"]) == 0.0
    proj_deleted = auth_client.get(f"/api/v1/projects/{proj_id}").json()
    assert all(x["id"] != exp_id for x in proj_deleted["expenses"])

    trash_exp = auth_client.get("/api/v1/trash?kind=expense").json()["items"]
    assert any(it["id"] == exp_id for it in trash_exp)

    assert auth_client.post(f"/api/v1/trash/expense/{exp_id}/restore").status_code == 200
    cost_restored = auth_client.get(f"/api/v1/projects/{proj_id}/cost").json()
    assert float(cost_restored["expenses_total"]) == 2500.0

    jr = auth_client.post(f"/api/v1/projects/{proj_id}/journal", json={
        "text": "Примерка рукава для теста",
        "kind": "note",
    })
    assert jr.status_code == 200, jr.text
    jr_id = jr.json()["id"]
    assert auth_client.delete(f"/api/v1/projects/{proj_id}/journal/{jr_id}").status_code == 200
    assert all(x["id"] != jr_id for x in auth_client.get(f"/api/v1/projects/{proj_id}/journal").json())
    assert auth_client.post(f"/api/v1/trash/journal/{jr_id}/restore").status_code == 200
    assert any(x["id"] == jr_id for x in auth_client.get(f"/api/v1/projects/{proj_id}/journal").json())

    # 3. Collection item + shopping item soft delete, restore, and empty trash
    col = auth_client.post("/api/v1/collections", json={"name": "Доска для теста корзины"})
    assert col.status_code == 200, col.text
    col_id = col.json()["id"]

    ci = auth_client.post(f"/api/v1/collections/{col_id}/items", json={
        "kind": "note",
        "title": "Идея кармана",
        "text": "Накладной карман",
    })
    assert ci.status_code == 200, ci.text
    ci_id = ci.json()["id"]
    assert auth_client.delete(f"/api/v1/collections/{col_id}/items/{ci_id}").status_code == 200
    assert all(x["id"] != ci_id for x in auth_client.get(f"/api/v1/collections/{col_id}").json()["items"])
    assert auth_client.post(f"/api/v1/trash/collection_item/{ci_id}/restore").status_code == 200
    assert any(x["id"] == ci_id for x in auth_client.get(f"/api/v1/collections/{col_id}").json()["items"])

    sh = auth_client.post("/api/v1/shopping", json={"name": "Пуговицы перламутровые", "qty": "6", "unit": "pcs"})
    assert sh.status_code == 200, sh.text
    sh_id = sh.json()["id"]
    assert auth_client.delete(f"/api/v1/shopping/{sh_id}").status_code == 200
    assert all(x["id"] != sh_id for x in auth_client.get("/api/v1/shopping").json()["items"])
    assert auth_client.post(f"/api/v1/trash/shopping/{sh_id}/restore").status_code == 200
    assert any(x["id"] == sh_id for x in auth_client.get("/api/v1/shopping").json()["items"])

    # Empty trash removes soft-deleted items cleanly
    assert auth_client.delete(f"/api/v1/collections/{col_id}/items/{ci_id}").status_code == 200
    assert auth_client.delete(f"/api/v1/shopping/{sh_id}").status_code == 200
    emptied = auth_client.delete("/api/v1/trash")
    assert emptied.status_code == 200, emptied.text
    assert emptied.json()["deleted"] >= 2
    remaining = auth_client.get("/api/v1/trash").json()
    remaining_ids = {(it["kind"], it["id"]) for it in remaining["items"]}
    assert ("collection_item", ci_id) not in remaining_ids
    assert ("shopping", sh_id) not in remaining_ids
    assert remaining["total"] == emptied.json()["kept"]
