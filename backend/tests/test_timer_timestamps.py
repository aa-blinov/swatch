from datetime import UTC, datetime, timedelta

import pytest

from conftest import make_project


@pytest.fixture(scope="module")
def api_client(client):
    r = client.post("/api/v1/auth/login", json={
        "username": "owner", "password": "secret-password",
    })
    if r.status_code != 200:
        r = client.post("/api/v1/auth/bootstrap", json={
            "username": "owner", "password": "secret-password",
        })
    assert r.status_code == 200, r.text
    client.headers.update({"X-CSRF-Token": client.cookies.get("swatch_csrf")})
    return client


def test_offline_timer_events_keep_real_timestamps(api_client):
    auth_client = api_client
    active = auth_client.get("/api/v1/work-sessions/active").json()
    if active and active.get("id"):
        auth_client.post(f"/api/v1/work-sessions/{active['id']}/complete")

    project = make_project(auth_client, "Учёт офлайн-времени")
    now = datetime.now(UTC)
    at = lambda minutes_ago: (now - timedelta(minutes=minutes_ago)).isoformat()

    started = auth_client.post("/api/v1/work-sessions/start", json={
        "project_id": project["id"], "at": at(120),
    })
    assert started.status_code == 200, started.text
    sid = started.json()["id"]

    paused = auth_client.post(f"/api/v1/work-sessions/{sid}/pause", json={"at": at(90)})
    assert paused.status_code == 200, paused.text
    assert paused.json()["accumulated_seconds"] == 30 * 60

    resumed = auth_client.post(f"/api/v1/work-sessions/{sid}/resume", json={"at": at(60)})
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["started_at"].startswith((now - timedelta(minutes=60)).strftime("%Y-%m-%dT%H:%M"))

    completed = auth_client.post(f"/api/v1/work-sessions/{sid}/complete", json={"at": at(30)})
    assert completed.status_code == 200, completed.text
    # 30 мин до паузы + 30 мин после возобновления
    assert completed.json()["duration_seconds"] == 60 * 60
