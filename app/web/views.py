from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.templating import Jinja2Templates
from app.kernel.sectors import SECTORS

ROOT = Path(__file__).resolve().parent
templates = Jinja2Templates(directory=ROOT / "templates")
router = APIRouter()


@router.get("/", response_class=HTMLResponse)
def home(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "successor.html", {})


@router.get("/classic", response_class=HTMLResponse)
def classic_home(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "home.html", {})


@router.get("/successor", response_class=HTMLResponse)
def successor(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "successor.html", {})


@router.get("/sign-in", response_class=HTMLResponse)
def sign_in(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "auth.html", {
        "mode": "login", "token": "", "invite_code": request.query_params.get("invite", ""),
        "next_url": request.query_params.get("next", "/"),
    })


@router.get("/register", response_class=HTMLResponse)
def register(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "auth.html", {
        "mode": "register", "token": "", "invite_code": request.query_params.get("invite", ""),
        "next_url": request.query_params.get("next", "/successor"),
        "sectors": list(SECTORS.items()),
    })


@router.get("/forgot-password", response_class=HTMLResponse)
def forgot_password(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "auth.html", {"mode": "forgot", "token": "", "invite_code": ""})


@router.get("/reset-password", response_class=HTMLResponse)
def reset_password(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "auth.html", {
        "mode": "reset", "token": request.query_params.get("token", ""), "invite_code": "",
    })


@router.get("/broilers", response_class=HTMLResponse)
def broilers(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "broilers.html", {})


@router.get("/sw.js")
def service_worker() -> FileResponse:
    return FileResponse(ROOT / "static" / "sw.js", media_type="text/javascript",
                        headers={"Service-Worker-Allowed": "/", "Cache-Control": "no-cache"})
