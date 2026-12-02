"""Environment-based settings.

Secret values use SecretStr so they do not appear when settings are printed.
"""

from functools import lru_cache
from pathlib import Path
import re

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


def _repo_root() -> Path | None:
    for parent in Path(__file__).resolve().parents:
        if (parent / ".git").exists() or (parent / "pyproject.toml").exists():
            return parent
    return None


def _find_env_file() -> Path | None:
    root = _repo_root()
    if root is not None:
        env_candidate = root / ".env"
        if env_candidate.is_file():
            return env_candidate
    local_candidate = Path(".env")
    if local_candidate.is_file():
        return local_candidate
    return None


class Settings(BaseSettings):
    """Values read from the environment and, when present, the repo `.env` file."""

    model_config = SettingsConfigDict(
        env_file=_find_env_file(),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "CoachingDesk"
    environment: str = "development"
    cors_origins: str = "http://127.0.0.1:5173,http://localhost:5173"
    supabase_url: str | None = None
    supabase_jwt_secret: SecretStr | None = None
    supabase_service_role_key: SecretStr | None = None
    supabase_jwt_audience: str = "authenticated"
    student_auth_secret: SecretStr | None = None
    jwks_cache_ttl_seconds: int = 300
    database_url: SecretStr | None = None
    gemini_api_key: SecretStr | None = Field(default=None)
    super_admin_emails: str = ""
    super_admin_phone: str = ""
    razorpay_key_id: str | None = None
    razorpay_key_secret: SecretStr | None = None
    razorpay_webhook_secret: SecretStr | None = None
    platform_upi_id: str = "6377850360-k6a8@ybl"
    subscription_monthly_price_inr: int = 500
    subscription_yearly_price_inr: int = 4999
    vapid_public_key: str = ""
    vapid_private_key: SecretStr | None = None
    vapid_subject: str = "mailto:admin@coachingdesk.app"

    @property
    def super_admin_email_set(self) -> frozenset[str]:
        return frozenset(
            email.strip().lower()
            for email in self.super_admin_emails.split(",")
            if email.strip()
        )

    @property
    def super_admin_phone_last10(self) -> str:
        digits = re.sub(r"\D", "", self.super_admin_phone or "")
        return digits[-10:] if len(digits) >= 10 else ""

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def normalized_supabase_url(self) -> str | None:
        if not self.supabase_url:
            return None
        cleaned = self.supabase_url.strip().rstrip("/")
        return cleaned or None

    @property
    def supabase_jwks_url(self) -> str | None:
        base = self.normalized_supabase_url
        return f"{base}/auth/v1/.well-known/jwks.json" if base else None

    @property
    def supabase_jwt_issuer(self) -> str | None:
        base = self.normalized_supabase_url
        return f"{base}/auth/v1" if base else None


@lru_cache
def get_settings() -> Settings:
    return Settings()
