import json
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.models import Farm, FarmMember, User, WorkspaceRecord
from app.kernel.auth import _check_csrf
from app.kernel.farms import current_user

router = APIRouter(prefix="/workspace")


class WorkspaceWrite(BaseModel):
    id: UUID
    kind: Literal["unit", "daily", "event", "ledger", "medical"]
    payload: dict[str, Any] = Field(default_factory=dict)
    deleted: bool = False


def _member(db: Session, farm_id: UUID, user_id: UUID) -> FarmMember:
    member = db.scalar(select(FarmMember).where(
        FarmMember.farm_id == farm_id, FarmMember.user_id == user_id))
    if not member:
        raise HTTPException(404, "Farm not found.")
    return member


@router.get("/{farm_id}/records")
def list_records(farm_id: UUID, request: Request, response: Response,
                 db: Session = Depends(get_db)) -> dict[str, list[dict[str, Any]]]:
    user, _ = current_user(request, response, db)
    member = _member(db, farm_id, user.id)
    query = (select(WorkspaceRecord, User.display_name)
             .join(User, User.id == WorkspaceRecord.updated_by)
             .where(WorkspaceRecord.farm_id == farm_id)
             .order_by(WorkspaceRecord.updated_at))
    rows = db.execute(query).all()
    allowed_units = set()
    if member.role == "worker":
        allowed_units = {record.id for record, _ in rows
                         if record.kind == "unit" and not record.is_deleted
                         and record.payload.get("species") in (member.sector_ids or [])}
    items = []
    for record, display_name in rows:
        if member.role == "worker":
            if record.kind == "unit" and record.id not in allowed_units:
                continue
            if record.kind == "ledger" and (
                not member.can_view_money or record.payload.get("unit_id") not in {str(unit_id) for unit_id in allowed_units}
            ):
                continue
            if record.kind in {"daily", "event", "medical"} and record.payload.get("unit_id") not in {
                str(unit_id) for unit_id in allowed_units
            }:
                continue
        items.append({
            "id": str(record.id), "kind": record.kind, "payload": record.payload,
            "deleted": record.is_deleted, "updated_by": str(record.updated_by),
            "updated_by_name": display_name, "updated_at": record.updated_at.isoformat(),
        })
    return {"items": items}


@router.put("/{farm_id}/records")
def save_record(farm_id: UUID, payload: WorkspaceWrite, request: Request, response: Response,
                db: Session = Depends(get_db)) -> dict[str, Any]:
    user, session = current_user(request, response, db)
    _check_csrf(request, session)
    member = _member(db, farm_id, user.id)
    if member.role == "worker":
        if payload.kind == "unit" or payload.kind == "ledger":
            raise HTTPException(403, "Your farm role cannot change this record.")
        if payload.kind in {"daily", "event", "medical"} and not member.can_submit_reports:
            raise HTTPException(403, "You do not have permission to submit reports.")
    if len(json.dumps(payload.payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) > 100_000:
        raise HTTPException(413, "This record is too large to save.")
    if not db.get(Farm, farm_id):
        raise HTTPException(404, "Farm not found.")
    if payload.kind in {"daily", "event", "ledger", "medical"}:
        try:
            unit_id = UUID(str(payload.payload.get("unit_id", "")))
        except ValueError as exc:
            raise HTTPException(422, "Choose a valid unit for this record.") from exc
        parent = db.get(WorkspaceRecord, unit_id)
        if not parent or parent.farm_id != farm_id or parent.kind != "unit" or parent.is_deleted:
            raise HTTPException(422, "This unit is not available in the shared farm.")
        if member.role == "worker" and parent.payload.get("species") not in (member.sector_ids or []):
            raise HTTPException(403, "You do not have access to this sector.")

    record = db.get(WorkspaceRecord, payload.id)
    if record and record.farm_id != farm_id:
        raise HTTPException(409, "This record belongs to another farm.")
    if record and member.role == "worker":
        if record.kind in {"unit", "ledger"}:
            raise HTTPException(403, "Your farm role cannot change this record.")
        try:
            existing_unit_id = UUID(str(record.payload.get("unit_id", "")))
        except ValueError:
            raise HTTPException(403, "You cannot change this report.") from None
        existing_unit = db.get(WorkspaceRecord, existing_unit_id)
        if (not existing_unit or existing_unit.farm_id != farm_id or existing_unit.kind != "unit"
                or existing_unit.payload.get("species") not in (member.sector_ids or [])):
            raise HTTPException(403, "You do not have access to this report.")
    if record is None:
        record = WorkspaceRecord(id=payload.id, farm_id=farm_id, kind=payload.kind,
                                 payload=payload.payload, is_deleted=payload.deleted,
                                 updated_by=user.id)
        db.add(record)
    else:
        record.kind = payload.kind
        record.payload = payload.payload
        record.is_deleted = payload.deleted
        record.updated_by = user.id
        record.updated_at = datetime.now(UTC)
    db.commit()
    return {"id": str(record.id), "kind": record.kind, "payload": record.payload,
            "deleted": record.is_deleted, "updated_by": str(record.updated_by),
            "updated_by_name": user.display_name,
            "updated_at": record.updated_at.isoformat()}
