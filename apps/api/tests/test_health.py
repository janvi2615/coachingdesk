"""Tests for the health route and the shared error shape."""

from fastapi.testclient import TestClient

from coachingdesk.core.config import Settings
from coachingdesk.main import create_app


def test_health_returns_ok() -> None:
    client = TestClient(create_app())
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_unknown_route_uses_error_shape() -> None:
    client = TestClient(create_app())
    response = client.get("/missing")

    assert response.status_code == 404
    assert response.json() == {
        "error": {"code": "not_found", "message": "Not Found"},
    }


def test_validation_error_hides_submitted_values() -> None:
    app = create_app()

    @app.get("/_test/needs-id")
    def needs_id(item_id: int) -> dict[str, int]:
        return {"item_id": item_id}

    client = TestClient(app)
    response = client.get("/_test/needs-id", params={"item_id": "secret-value"})

    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "validation_error"
    assert body["error"]["message"] == "Invalid request"
    assert "secret-value" not in response.text


def test_unhandled_error_hides_exception_text() -> None:
    app = create_app()

    @app.get("/_test/boom")
    def boom() -> dict[str, str]:
        raise RuntimeError("database password=secret")

    client = TestClient(app, raise_server_exceptions=False)
    response = client.get("/_test/boom")

    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "internal_error", "message": "Something went wrong"},
    }
    assert "secret" not in response.text


def test_settings_read_cors_origins_and_hide_secrets(monkeypatch) -> None:
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:5173, http://127.0.0.1:5173")
    monkeypatch.setenv("GEMINI_API_KEY", "super-secret-key")

    settings = Settings(_env_file=None)

    assert settings.cors_origin_list == [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]
    assert "super-secret-key" not in repr(settings)
