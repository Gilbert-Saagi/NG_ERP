from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_sign_in_shell_renders() -> None:
    response = client.get("/sign-in")
    assert response.status_code == 200
    assert "Welcome back" in response.text
    assert "Content-Security-Policy" in response.headers
    assert response.headers["cache-control"] == "no-store"


def test_home_shell_is_static_and_installable_offline() -> None:
    response = client.get("/")
    assert response.status_code == 200
    assert "save on this phone first" in response.text
    assert 'id="batchPanel"' in response.text
    assert "/static/manifest.webmanifest" in response.text


def test_pre_auth_csrf_and_service_worker_routes() -> None:
    csrf = client.get("/api/v1/auth/csrf")
    assert csrf.status_code == 200
    assert csrf.cookies.get("b_records_pre_csrf")
    assert csrf.json()["csrf_token"]

    worker = client.get("/sw.js")
    assert worker.status_code == 200
    assert worker.headers["service-worker-allowed"] == "/"
