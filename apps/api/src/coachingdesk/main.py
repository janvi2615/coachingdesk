"""FastAPI application factory."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from coachingdesk.api.router import api_router
from coachingdesk.core.config import Settings, get_settings
from coachingdesk.core.errors import register_exception_handlers
from coachingdesk.db.session import create_database_manager, ensure_runtime_schema_updates

logger = logging.getLogger(__name__)


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    db_manager = getattr(app.state, "db", None)
    if db_manager is not None:
        try:
            await ensure_runtime_schema_updates(db_manager)
        except Exception as exc:
            logger.warning("Could not auto-verify runtime schema updates: %s", exc)
    try:
        yield
    finally:
        if db_manager is not None:
            await db_manager.dispose()


def create_app(settings: Settings | None = None) -> FastAPI:
    resolved = settings or get_settings()
    app = FastAPI(title=resolved.app_name, version="0.1.0", lifespan=_lifespan)
    app.state.settings = resolved
    app.state.db = create_database_manager(resolved)
    app.state.jwk_client = None
    register_exception_handlers(app)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved.cors_origin_list,
        allow_origin_regex=(
            r"^(https?://(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|"
            r"10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?|"
            r"https://.*\.vercel\.app)$"
        ),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )
    app.include_router(api_router)
    return app


app = create_app()
