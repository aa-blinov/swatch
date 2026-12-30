from tests.test_soft_trash import _make_png_bytes


def test_move_item_between_collections(auth_client):
    def new(name):
        return auth_client.post("/api/v1/collections", json={"name": name}).json()["id"]

    def items(cid):
        return auth_client.get(f"/api/v1/collections/{cid}").json()["items"]

    a, b = new("А"), new("Б")
    media = auth_client.post("/api/v1/media/upload", params={"owner_type": "collection", "owner_id": a},
                             files={"file": ("x.png", _make_png_bytes(), "image/png")}).json()["id"]
    auth_client.patch(f"/api/v1/collections/{a}", json={"name": "А", "cover_media_id": media})
    photo = auth_client.post(f"/api/v1/collections/{a}/items", json={"kind": "media", "media_id": media}).json()["id"]

    # в новую идею
    r = auth_client.post(f"/api/v1/collections/{a}/items/{photo}/move", json={"new_name": " Новая "})
    assert r.status_code == 200, r.text
    assert r.json()["name"] == "Новая"
    assert items(a) == []
    assert auth_client.get(f"/api/v1/collections/{a}").json()["cover_url"] is None
    assert [i["id"] for i in items(r.json()["id"])] == [photo]

    # в существующую, материал не задваивается
    mat = auth_client.post("/api/v1/materials", json={
        "name": "Лён", "material_type": "fabric", "base_unit": "m"}).json()["id"]
    first = auth_client.post(f"/api/v1/collections/{a}/items", json={"kind": "material", "ref_id": mat}).json()["id"]
    auth_client.post(f"/api/v1/collections/{b}/items", json={"kind": "material", "ref_id": mat})
    assert auth_client.post(f"/api/v1/collections/{a}/items/{first}/move",
                            json={"collection_id": b}).status_code == 200
    assert items(a) == []
    assert len(items(b)) == 1

    note = auth_client.post(f"/api/v1/collections/{a}/items", json={"kind": "note", "text": "x"}).json()["id"]
    assert auth_client.post(f"/api/v1/collections/{a}/items/{note}/move", json={}).status_code == 400
    assert auth_client.post(f"/api/v1/collections/{b}/items/{note}/move",
                            json={"collection_id": a}).status_code == 404
    auth_client.delete(f"/api/v1/collections/{b}")
    assert auth_client.post(f"/api/v1/collections/{a}/items/{note}/move",
                            json={"collection_id": b}).status_code == 404
    assert len(items(a)) == 1
