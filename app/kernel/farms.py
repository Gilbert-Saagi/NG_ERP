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
from app.kernel.sectors import DEFAULT_SECTORS, SECTORS

router = APIRouter(prefix="/farms")


class FarmInput(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    sector_ids: list[str] = Field(default_factory=lambda: DEFAULT_SECTORS.copy(), max_length=len(SECTORS))

    @field_validator("sector_ids")
    @classmethod
    def valid_sectors(cls, value: list[str]) -> list[str]:
        if not value or len(value) != len(set(value)) or any(key not in SECTORS for key in value):
            raise ValueError("Choose at least one valid farm sector.")
        return value

    @field_validator("name")
    @classmethod
    def trim_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Farm name cannot be empty.")
        return value


class InviteInput(BaseModel):
    sector_ids: list[str] = Field(default_factory=list, max_length=len(SECTORS))
    can_submit_reports: bool = True
    can_view_money: bool = False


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
               db: Session = Depends(get_db)) -> dict[str, list[dict[str, object]]]:
    user, _ = current_user(request, response, db)
    rows = db.execute(select(Farm, FarmMember).join(FarmMember).where(FarmMember.user_id == user.id)).all()
    return {"items": [{"id": str(farm.id), "name": farm.name, "timezone": farm.timezone,
                       "currency": farm.currency, "role": member.role, "sectors": farm.sectors,
                       "sector_ids": member.sector_ids,
                       "can_submit_reports": member.can_submit_reports,
                       "can_view_money": member.can_view_money} for farm, member in rows]}


@router.post("")
def create_farm(payload: FarmInput, request: Request, response: Response,
                db: Session = Depends(get_db)) -> dict[str, str]:
    user, session = current_user(request, response, db)
    _check_csrf(request, session)
    farm = Farm(name=payload.name.strip(), sectors=payload.sector_ids)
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
    if not member or member.role not in {"owner", "manager"}:
        raise HTTPException(404, "Farm not found.")
    rows = db.execute(select(User.id, User.display_name, User.email, User.phone, FarmMember)
                      .join(FarmMember, FarmMember.user_id == User.id)
                      .where(FarmMember.farm_id == farm_id)).all()
    return {"items": [{"id": str(row.id), "display_name": row.display_name, "email": row.email,
                       "phone": row.phone, "role": member.role, "sector_ids": member.sector_ids,
                       "can_submit_reports": member.can_submit_reports, "can_view_money": member.can_view_money}
                      for row, member in rows]}


@router.post("/{farm_id}/invite")
def create_invite(farm_id: UUID, request: Request, response: Response,
                  payload: InviteInput | None = None,
                  db: Session = Depends(get_db)) -> dict[str, str]:
    user, session = current_user(request, response, db)
    _check_csrf(request, session)
    member = db.scalar(select(FarmMember).where(
        FarmMember.farm_id == farm_id, FarmMember.user_id == user.id))
    if not member or member.role not in {"owner", "manager"}:
        raise HTTPException(404, "Farm not found.")
    payload = payload or InviteInput()
    farm = db.get(Farm, farm_id)
    selected = payload.sector_ids or list(farm.sectors)
    if len(selected) != len(set(selected)) or any(key not in farm.sectors for key in selected):
        raise HTTPException(422, "Worker access must use sectors enabled for this farm.")
    raw, digest = new_token()
    expires_at = datetime.now(UTC) + timedelta(days=7)
    db.add(FarmInvite(token_hash=digest, farm_id=farm_id, role="worker", sector_ids=selected,
                      can_submit_reports=payload.can_submit_reports, can_view_money=payload.can_view_money,
                      created_by=user.id, expires_at=expires_at))
    db.commit()
    invite_url = f"{get_settings().public_origin.rstrip('/')}/register?invite={raw}&next=%2Fsuccessor"
    return {"invite_url": invite_url, "expires_at": expires_at.isoformat()}
