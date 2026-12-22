import secrets
import smtplib
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session
from sqlalchemy.sql import Select

from app.core.config import get_settings
from app.core.db import get_db
from app.core.models import Farm, FarmInvite, FarmMember, PasswordReset, User, UserSession
from app.core.security import expiry, hash_password, new_token, token_digest, verify_password
from app.kernel.sectors import DEFAULT_SECTORS, SECTORS

router = APIRouter(prefix="/auth")
COOKIE_NAME = "b_records_session"
PRE_CSRF_COOKIE = "b_records_pre_csrf"


class RegisterInput(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, min_length=7, max_length=32)
    password: str = Field(min_length=10, max_length=256)
    farm_name: str = Field(min_length=1, max_length=160)
    sector_ids: list[str] = Field(default_factory=lambda: DEFAULT_SECTORS.copy(), max_length=len(SECTORS))
    invite_code: str | None = Field(default=None, max_length=200)

    @field_validator("display_name", "farm_name")
    @classmethod
    def trim_required_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("This field cannot be empty.")
        return value

    @model_validator(mode="after")
    def has_contact(self) -> "RegisterInput":
        if not self.email and not self.phone:
            raise ValueError("Enter an email address or phone number.")
        return self

    @field_validator("sector_ids")
    @classmethod
    def valid_sectors(cls, value: list[str]) -> list[str]:
        if not value or len(value) != len(set(value)) or any(key not in SECTORS for key in value):
            raise ValueError("Choose at least one valid farm sector.")
        return value


class LoginInput(BaseModel):
    identity: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=256)
    invite_code: str | None = Field(default=None, max_length=200)


class ResetRequest(BaseModel):
    identity: str = Field(min_length=3, max_length=320)


class ResetPassword(BaseModel):
    token: str
    password: str = Field(min_length=10, max_length=256)


def _set_session(db: Session, user: User, response: Response) -> str:
    raw, digest = new_token()
    csrf, _ = new_token()
    db.add(UserSession(token_hash=digest, user_id=user.id, csrf_token=csrf, expires_at=expiry()))
    response.set_cookie(COOKIE_NAME, raw, httponly=True, secure=get_settings().secure_cookies,
                        samesite="lax", max_age=get_settings().session_ttl_days * 86400,
                        path="/")
    return csrf


def _identity_query(identity: str) -> Select[User]:
    normalized = identity.strip().lower()
    return select(User).where((User.email == normalized) | (User.phone == identity.strip()))


@router.post("/register")
def register(payload: RegisterInput, request: Request, response: Response,
             db: Session = Depends(get_db)) -> dict[str, bool | str]:
    _check_pre_csrf(request)
    email = str(payload.email).lower() if payload.email else None
    phone = payload.phone.strip() if payload.phone else None
    if email and db.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(409, "An account with that email already exists.")
    if phone and db.scalar(select(User.id).where(User.phone == phone)):
        raise HTTPException(409, "An account with that phone number already exists.")
    invite = None
    if payload.invite_code:
        invite = db.get(FarmInvite, token_digest(payload.invite_code.strip()))
        if not invite or invite.used_at or invite.expires_at <= datetime.now(UTC):
            raise HTTPException(400, "This farm invitation is invalid or has expired.")
    user = User(display_name=payload.display_name.strip(), email=email, phone=phone,
                password_hash=hash_password(payload.password))
    db.add(user)
    db.flush()
    if invite:
        farm_id = invite.farm_id
        db.add(FarmMember(farm_id=farm_id, user_id=user.id, role=invite.role,
                          sector_ids=invite.sector_ids, can_submit_reports=invite.can_submit_reports,
                          can_view_money=invite.can_view_money))
        invite.used_at = datetime.now(UTC)
    else:
        farm = Farm(name=payload.farm_name.strip(), sectors=payload.sector_ids)
        db.add(farm)
        db.flush()
        farm_id = farm.id
        db.add(FarmMember(farm_id=farm.id, user_id=user.id, role="owner"))
    csrf = _set_session(db, user, response)
    db.commit()
    return {"ok": True, "csrf_token": csrf, "user_id": str(user.id), "farm_id": str(farm_id)}


@router.post("/login")
def login(payload: LoginInput, request: Request, response: Response,
          db: Session = Depends(get_db)) -> dict[str, bool | str]:
    _check_pre_csrf(request)
    user = db.scalar(_identity_query(payload.identity))
    if not user or not user.is_active or not verify_password(user.password_hash, payload.password):
        raise HTTPException(401, "The email/phone or password is incorrect.")
    joined_farm_id = None
    if payload.invite_code:
        invite = db.get(FarmInvite, token_digest(payload.invite_code.strip()))
        if not invite or invite.used_at or invite.expires_at <= datetime.now(UTC):
            raise HTTPException(400, "This farm invitation is invalid or has expired.")
        membership = db.scalar(select(FarmMember).where(
            FarmMember.farm_id == invite.farm_id, FarmMember.user_id == user.id))
        if not membership:
            db.add(FarmMember(farm_id=invite.farm_id, user_id=user.id, role=invite.role,
                              sector_ids=invite.sector_ids, can_submit_reports=invite.can_submit_reports,
                              can_view_money=invite.can_view_money))
        invite.used_at = datetime.now(UTC)
        joined_farm_id = invite.farm_id
    csrf = _set_session(db, user, response)
    db.commit()
    return {"ok": True, "csrf_token": csrf, "user_id": str(user.id),
            "farm_id": str(joined_farm_id) if joined_farm_id else ""}


@router.post("/logout")
def logout(request: Request, response: Response,
           db: Session = Depends(get_db)) -> dict[str, bool]:
    raw = request.cookies.get(COOKIE_NAME)
    if raw:
        session = db.get(UserSession, token_digest(raw))
        if session:
            _check_csrf(request, session)
            db.delete(session)
            db.commit()
    response.delete_cookie(COOKIE_NAME, path="/")
    return {"ok": True}


def _check_csrf(request: Request, session: UserSession) -> None:
    supplied = request.headers.get("x-csrf-token") or request.headers.get("x-csrf-token-form")
    if not supplied or not secrets.compare_digest(supplied, session.csrf_token):
        raise HTTPException(403, "Security token expired. Reload the page and try again.")


@router.get("/csrf")
def issue_pre_auth_csrf(response: Response) -> dict[str, str]:
    token, _ = new_token()
    response.set_cookie(PRE_CSRF_COOKIE, token, httponly=True, secure=get_settings().secure_cookies,
                        samesite="lax", max_age=3600, path="/")
    return {"csrf_token": token}


def _check_pre_csrf(request: Request) -> None:
    cookie = request.cookies.get(PRE_CSRF_COOKIE, "")
    supplied = request.headers.get("x-csrf-token", "")
    if not cookie or not supplied or not secrets.compare_digest(cookie, supplied):
        raise HTTPException(403, "Security token expired. Reload the page and try again.")


def _send_reset_email(email: str, url: str) -> None:
    settings = get_settings()
    if not settings.smtp_host:
        if settings.app_env == "development":
            print(f"Password reset link for {email}: {url}")
        return
    message = EmailMessage()
    message["Subject"] = "Reset your SAAGI password"
    message["From"] = settings.smtp_from
    message["To"] = email
    message.set_content(f"Use this link within 30 minutes to reset your password:\n\n{url}\n")
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
        smtp.starttls()
        if settings.smtp_username:
            smtp.login(settings.smtp_username, settings.smtp_password)
        smtp.send_message(message)


@router.post("/password-reset/request")
def request_password_reset(payload: ResetRequest, request: Request,
                            db: Session = Depends(get_db)) -> dict[str, bool | str]:
    _check_pre_csrf(request)
    user = db.scalar(_identity_query(payload.identity))
    if user and user.email:
        raw, digest = new_token()
        db.add(PasswordReset(token_hash=digest, user_id=user.id, expires_at=datetime.now(UTC) + timedelta(minutes=30)))
        db.commit()
        _send_reset_email(user.email, f"{get_settings().public_origin}/reset-password?token={raw}")
    return {"ok": True, "message": "If that account has an email address, a reset link will be sent."}


@router.post("/password-reset/confirm")
def confirm_password_reset(payload: ResetPassword, request: Request,
                           db: Session = Depends(get_db)) -> dict[str, bool]:
    _check_pre_csrf(request)
    reset = db.get(PasswordReset, token_digest(payload.token))
    if not reset or reset.used or reset.expires_at <= datetime.now(UTC):
        raise HTTPException(400, "This reset link is invalid or expired.")
    user = db.get(User, reset.user_id)
    if not user:
        raise HTTPException(400, "This reset link is invalid or expired.")
    user.password_hash = hash_password(payload.password)
    reset.used = True
    for session in db.scalars(select(UserSession).where(UserSession.user_id == user.id)):
        db.delete(session)
    db.commit()
    return {"ok": True}


@router.get("/session")
def session_info(request: Request, response: Response,
                 db: Session = Depends(get_db)) -> dict[str, object]:
    raw = request.cookies.get(COOKIE_NAME)
    session = db.get(UserSession, token_digest(raw)) if raw else None
    if not session or session.expires_at <= datetime.now(UTC):
        return {"authenticated": False}
    assert raw is not None
    session.expires_at = expiry()
    db.commit()
    response.set_cookie(COOKIE_NAME, raw, httponly=True, secure=get_settings().secure_cookies,
                        samesite="lax", max_age=get_settings().session_ttl_days * 86400,
                        path="/")
    user = db.get(User, session.user_id)
    return {"authenticated": bool(user and user.is_active),
            "user": {"id": str(user.id), "display_name": user.display_name} if user else None,
            "csrf_token": session.csrf_token}
