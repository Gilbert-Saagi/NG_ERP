from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.templating import Jinja2Templates

ROOT = Path(__file__).resolve().parent
templates = Jinja2Templates(directory=ROOT / "templates")
router = APIRouter()


@router.get("/", response_class=HTMLResponse)
def home(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "home.html", {})


@router.get("/sign-in", response_class=HTMLResponse)
def sign_in(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "auth.html", {"request": request, "mode": "login"})


@router.get("/register", response_class=HTMLResponse)
def register_page(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "auth.html", {"request": request, "mode": "register"})


@router.get("/forgot-password", response_class=HTMLResponse)
def forgot_password(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "auth.html", {"request": request, "mode": "forgot"})


@router.get("/reset-password", response_class=HTMLResponse)
def reset_password_page(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "auth.html", {"request": request, "mode": "reset", "token": request.query_params.get("token", "")})


@router.get("/sw.js")
def service_worker() -> FileResponse:
    return FileResponse(ROOT / "static" / "sw.js", media_type="text/javascript",
                        headers={"Service-Worker-Allowed": "/", "Cache-Control": "no-cache"})
