from fastapi import FastAPI, Request, Response
from fastapi.middleware.httpsredirect import HTTPSRedirectMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from starlette.middleware.base import RequestResponseEndpoint

from app.core.config import get_settings
from app.core.db import engine
from app.kernel.auth import router as auth_router
from app.kernel.farms import router as farms_router
from app.kernel.sync import router as sync_router
from app.kernel.workspace import router as workspace_router
from app.web.views import ROOT
from app.web.views import router as web_router

settings = get_settings()
app = FastAPI(title="SAAGI Poultry Management", version="2.0.0", docs_url="/api/docs")

if settings.secure_cookies:
    app.add_middleware(HTTPSRedirectMiddleware)

app.include_router(auth_router, prefix="/api/v1")
app.include_router(farms_router, prefix="/api/v1")
app.include_router(sync_router, prefix="/api/v1")
app.include_router(workspace_router, prefix="/api/v1")
app.include_router(web_router)
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


@app.middleware("http")
async def security_headers(request: Request, call_next: RequestResponseEndpoint) -> Response:
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if request.url.path.startswith("/api/") or "text/html" in response.headers.get("content-type", ""):
        response.headers["Cache-Control"] = "no-store"
    if settings.secure_cookies:
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


@app.get("/api/health")
def health() -> dict[str, str]:
    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))
    return {"status": "ok", "service": "b-records"}
