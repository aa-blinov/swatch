import os
import tempfile

os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(
    tempfile.mkdtemp(prefix="swatch-test-"), "test.db")
os.environ["MEDIA_DIR"] = os.path.join(tempfile.gettempdir(), "swatch-test-media")

import pytest
from fastapi.testclient import TestClient

from app.core import ratelimit
from app.main import app


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="session")
def auth_client(client):
    r = client.post("/api/v1/auth/bootstrap",
                    json={"username": "owner", "password": "secret-password"})
    assert r.status_code == 200, r.text
    # CSRF: заголовок повторяем из cookie
    token = client.cookies.get("swatch_csrf")
    client.headers.update({"X-CSRF-Token": token})
    return client


def make_material(client, name="Лён шалфейный", qty="5", unit_cost="3500", width_mm=1500):
    r = client.post("/api/v1/materials/quick", json={
        "name": name, "material_type": "fabric", "qty": qty, "unit": "m",
        "unit_cost": unit_cost, "width_mm": width_mm,
        "cuts": [{"length_mm": int(float(qty) * 1000), "width_mm": width_mm}],
    })
    assert r.status_code == 200, r.text
    return r.json()


def make_project(client, name="Платье"):
    r = client.post("/api/v1/projects", json={"name": name, "project_type": "Платье"})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(autouse=True)
def fresh_limits():
    # Все тесты ходят с одного адреса, счётчики попыток не должны переходить из одного в другой
    ratelimit._hits.clear()
