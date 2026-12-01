from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_db
from app.core.models import Farm, FarmInvite, FarmMember, User, UserSession
from app.core.security import expiry, new_token, token_digest
from app.kernel.auth import COOKIE_NAME, _check_csrf

router = APIRouter(prefix="/farms")


class FarmInput(BaseModel):
    name: str = Field(min_length=1, max_length=160)

    @field_validator("name")
    @classmethod
    def trim_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Farm name cannot be empty.")
        return value


def current_user(request: Request, response: Response, db: Session) -> tuple[User, UserSession]:
    raw = request.cookies.get(COOKIE_NAME)
    session = db.get(UserSession, token_digest(raw)) if raw else None
    if not session or session.expires_at <= datetime.now(UTC):
        raise HTTPException(401, "Sign in to continue.")
    assert raw is not None
    user = db.get(User, session.user_id)
    if not user or not user.is_active:
        raise HTTPException(401, "Sign in to continue.")
    session.expires_at = expiry()
    db.commit()
    response.set_cookie(COOKIE_NAME, raw, httponly=True, secure=get_settings().secure_cookies,
                        samesite="lax", max_age=get_settings().session_ttl_days * 86400,
                        path="/")
    return user, session


@router.get("")
def list_farms(request: Request, response: Response,
               db: Session = Depends(get_db)) -> dict[str, list[dict[str, str]]]:
    user, _ = current_user(request, response, db)
    rows = db.execute(select(Farm, FarmMember.role).join(FarmMember).where(FarmMember.user_id == user.id)).all()
    return {"items": [{"id": str(farm.id), "name": farm.name, "timezone": farm.timezone,
                       "currency": farm.currency, "role": role} for farm, role in rows]}


@router.post("")
def create_farm(payload: FarmInput, request: Request, response: Response,
                db: Session = Depends(get_db)) -> dict[str, str]:
    user, session = current_user(request, response, db)
    _check_csrf(request, session)
    farm = Farm(name=payload.name.strip())
    db.add(farm)
    db.flush()
    db.add(FarmMember(farm_id=farm.id, user_id=user.id, role="owner"))
    db.commit()
    return {"id": str(farm.id), "name": farm.name, "role": "owner"}


@router.get("/{farm_id}/members")
def list_members(farm_id: UUID, request: Request, response: Response,
                 db: Session = Depends(get_db)) -> dict[str, list[dict[str, str | None]]]:
    user, _ = current_user(request, response, db)
    member = db.scalar(select(FarmMember).where(FarmMember.farm_id == farm_id, FarmMember.user_id == user.id))
    if not member:
        raise HTTPException(404, "Farm not found.")
    rows = db.execute(select(User.id, User.display_name, User.email, User.phone, FarmMember.role)
                      .join(FarmMember, FarmMember.user_id == User.id)
                      .where(FarmMember.farm_id == farm_id)).all()
    return {"items": [{"id": str(row.id), "display_name": row.display_name, "email": row.email,
                       "phone": row.phone, "role": row.role} for row in rows]}


@router.post("/{farm_id}/invite")
def create_invite(farm_id: UUID, request: Request, response: Response,
                  db: Session = Depends(get_db)) -> dict[str, str]:
    user, session = current_user(request, response, db)
    _check_csrf(request, session)
    member = db.scalar(select(FarmMember).where(
        FarmMember.farm_id == farm_id, FarmMember.user_id == user.id))
    if not member or member.role not in {"owner", "manager"}:
        raise HTTPException(404, "Farm not found.")
    raw, digest = new_token()
    expires_at = datetime.now(UTC) + timedelta(days=7)
    db.add(FarmInvite(token_hash=digest, farm_id=farm_id, role="worker",
                      created_by=user.id, expires_at=expires_at))
    db.commit()
    invite_url = f"{get_settings().public_origin.rstrip('/')}/register?invite={raw}&next=%2Fsuccessor"
    return {"invite_url": invite_url, "expires_at": expires_at.isoformat()}
