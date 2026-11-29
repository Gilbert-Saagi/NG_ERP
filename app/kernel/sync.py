from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.models import (
    Batch,
    BatchAccess,
    ChangeLog,
    Farm,
    FarmMember,
    SyncConflict,
    SyncOpApplied,
)
from app.kernel.auth import _check_csrf
from app.kernel.farms import current_user

router = APIRouter(prefix="/sync")
MAX_OPERATIONS = 100
MAX_PAGE_SIZE = 500
BATCH_FIELDS = {"batch_type", "name", "farmer_name", "house_pen", "house_length_m",
                "house_width_m", "supplier_name", "placement_date", "status", "comments"}
TEXT_LIMITS = {"name": 160, "farmer_name": 160, "house_pen": 160,
               "supplier_name": 160, "comments": 10_000}


class SyncOperation(BaseModel):
    op_id: UUID
    entity: Literal["batch"]
    entity_id: UUID
    op: Literal["upsert", "delete"]
    fields: dict[str, Any] = Field(default_factory=dict)
    base_version: int = Field(ge=0)
    client_ts: datetime


class PushInput(BaseModel):
    farm_id: UUID
    operations: list[SyncOperation] = Field(min_length=1, max_length=MAX_OPERATIONS)


def _member(db: Session, farm_id: UUID, user_id: UUID) -> FarmMember:
    member = db.scalar(select(FarmMember).where(FarmMember.farm_id == farm_id,
                                                FarmMember.user_id == user_id))
    if not member:
        raise HTTPException(404, "Farm not found.")
    return member


def _worker_can_access(db: Session, batch_id: UUID, user_id: UUID) -> bool:
    return db.scalar(select(BatchAccess.id).where(BatchAccess.batch_id == batch_id,
                                                   BatchAccess.user_id == user_id)) is not None


def _normalize_fields(fields: dict[str, Any], *, creating: bool) -> dict[str, Any]:
    unknown = set(fields) - BATCH_FIELDS
    if unknown:
        raise ValueError(f"Unsupported batch fields: {', '.join(sorted(unknown))}.")
    if creating and not {"batch_type", "name"}.issubset(fields):
        raise ValueError("A new batch needs a type and a name.")
    clean: dict[str, Any] = {}
    for key, value in fields.items():
        if key == "batch_type":
            if not isinstance(value, str) or value not in {"broiler", "layer", "breeder"}:
                raise ValueError("Choose broiler, layer, or breeder for the batch type.")
            clean[key] = value
        elif key == "status":
            if not isinstance(value, str) or value not in {"active", "closed", "archived"}:
                raise ValueError("Batch status is invalid.")
            clean[key] = value
        elif key in TEXT_LIMITS:
            if value is None and key != "name":
                clean[key] = None
                continue
            if not isinstance(value, str):
                raise ValueError(f"{key.replace('_', ' ').title()} must be text.")
            value = value.strip()
            if (not value and key == "name") or len(value) > TEXT_LIMITS[key]:
                raise ValueError(f"Enter a valid {key.replace('_', ' ')} (maximum {TEXT_LIMITS[key]} characters).")
            clean[key] = value
        elif key == "placement_date":
            if value in (None, ""):
                clean[key] = None
            elif isinstance(value, date):
                clean[key] = value
            elif not isinstance(value, str):
                raise ValueError("Placement date must be a calendar date.")
            else:
                try:
                    clean[key] = date.fromisoformat(value)
                except ValueError as exc:
                    raise ValueError("Placement date must be a calendar date.") from exc
                if not isinstance(clean[key], date):
                    raise ValueError("Placement date must be a calendar date.")
        else:
            if value in (None, ""):
                clean[key] = None
                continue
            try:
                amount = Decimal(str(value))
            except (InvalidOperation, ValueError) as exc:
                raise ValueError("House dimensions must be numbers.") from exc
            if not amount.is_finite() or amount < 0:
                raise ValueError("House dimensions cannot be negative.")
            clean[key] = amount
    return clean


def _json_safe(values: dict[str, Any]) -> dict[str, Any]:
    return {key: value.isoformat() if isinstance(value, (date, datetime)) else
            str(value) if isinstance(value, Decimal) else value for key, value in values.items()}


def _snapshot(batch: Batch) -> dict[str, Any]:
    fields = {key: getattr(batch, key) for key in BATCH_FIELDS}
    return {"id": str(batch.id), "farm_id": str(batch.farm_id), **_json_safe(fields),
            "created_by": str(batch.created_by), "updated_by": str(batch.updated_by) if batch.updated_by else None,
            "version": batch.version, "updated_at": batch.updated_at.isoformat() if batch.updated_at else None,
            "deleted_at": batch.deleted_at.isoformat() if batch.deleted_at else None}


def _next_change(db: Session, farm_id: UUID) -> int:
    farm = db.scalar(select(Farm).where(Farm.id == farm_id).with_for_update())
    if not farm:
        raise HTTPException(404, "Farm not found.")
    farm.change_seq += 1
    db.flush()
    return farm.change_seq


def _append_change(db: Session, *, farm_id: UUID, batch: Batch, operation: str,
                   fields: dict[str, Any], actor_id: UUID) -> int:
    seq = _next_change(db, farm_id)
    db.add(ChangeLog(farm_id=farm_id, change_seq=seq, entity="batch", entity_id=batch.id,
                     operation=operation, changed_fields=_json_safe(fields), version=batch.version,
                     actor_id=actor_id))
    return seq


def _apply_one(db: Session, farm_id: UUID, user_id: UUID, role: str,
               operation: SyncOperation) -> dict[str, Any]:
    prior = db.get(SyncOpApplied, operation.op_id)
    if prior:
        if prior.farm_id != farm_id:
            return {"op_id": str(operation.op_id), "status": "rejected", "reason": "Operation id is already used."}
        return prior.result

    # Serialize operations for one farm, then recheck idempotency after waiting for the lock.
    _next_change_guard = db.scalar(select(Farm).where(Farm.id == farm_id).with_for_update())
    if not _next_change_guard:
        raise HTTPException(404, "Farm not found.")
    prior = db.get(SyncOpApplied, operation.op_id)
    if prior:
        if prior.farm_id != farm_id:
            return {"op_id": str(operation.op_id), "status": "rejected", "reason": "Operation id is already used."}
        return prior.result

    batch = db.scalar(select(Batch).where(Batch.id == operation.entity_id).with_for_update())
    try:
        if batch is None:
            if operation.op != "upsert":
                raise ValueError("This batch is not on the server.")
            if role == "worker":
                raise ValueError("Only a farm owner or manager can create a batch.")
            fields = _normalize_fields(operation.fields, creating=True)
            batch = Batch(id=operation.entity_id, farm_id=farm_id,
                          created_by=user_id, updated_by=user_id, **fields)
            db.add(batch)
            db.flush()
            batch.version = 1
            seq = _append_change(db, farm_id=farm_id, batch=batch, operation="upsert",
                                 fields=fields, actor_id=user_id)
            result: dict[str, Any] = {"op_id": str(operation.op_id), "status": "applied",
                                      "entity_id": str(batch.id), "version": batch.version,
                                      "change_seq": seq, "applied_fields": list(fields)}
        else:
            if batch.farm_id != farm_id:
                raise ValueError("This batch is not available in this farm.")
            if role == "worker" and not _worker_can_access(db, batch.id, user_id):
                raise ValueError("You do not have access to this batch.")
            if batch.deleted_at:
                raise ValueError("This batch has been deleted.")
            if operation.base_version > batch.version:
                raise ValueError("This device has a batch version from the future. Sync the latest farm data first.")
            if operation.op == "delete":
                if operation.base_version != batch.version:
                    delete_conflicts = {"__delete__": {"server_version": batch.version,
                                                         "mine": "delete", "server": "keep"}}
                    result = {"op_id": str(operation.op_id), "status": "conflict",
                              "entity_id": str(batch.id), "version": batch.version,
                              "conflicts": delete_conflicts}
                else:
                    batch.deleted_at = datetime.now(UTC)
                    batch.updated_by = user_id
                    batch.version += 1
                    seq = _append_change(db, farm_id=farm_id, batch=batch, operation="delete",
                                         fields={}, actor_id=user_id)
                    result = {"op_id": str(operation.op_id), "status": "applied", "entity_id": str(batch.id),
                              "version": batch.version, "change_seq": seq}
            else:
                fields = _normalize_fields(operation.fields, creating=False)
                if "batch_type" in fields and fields["batch_type"] != batch.batch_type:
                    raise ValueError("A batch type cannot be changed after creation.")
                changed_since_base: set[str] = set()
                if operation.base_version < batch.version:
                    changed_since_base = set()
                    logs = db.scalars(select(ChangeLog).where(
                        ChangeLog.farm_id == farm_id, ChangeLog.entity == "batch",
                        ChangeLog.entity_id == batch.id, ChangeLog.version > operation.base_version,
                    )).all()
                    for log in logs:
                        changed_since_base.update(log.changed_fields)
                conflicts: dict[str, Any] = {}
                accepted: dict[str, Any] = {}
                for key, value in fields.items():
                    server_value = getattr(batch, key)
                    same = server_value == value
                    if key in changed_since_base and not same:
                        conflicts[key] = {"server": _json_safe({key: server_value})[key],
                                          "mine": _json_safe({key: value})[key],
                                          "server_version": batch.version,
                                          "entered_by": str(batch.updated_by) if batch.updated_by else None}
                    else:
                        accepted[key] = value
                if accepted:
                    for key, value in accepted.items():
                        setattr(batch, key, value)
                    batch.updated_by = user_id
                    batch.updated_at = datetime.now(UTC)
                    batch.version += 1
                    seq = _append_change(db, farm_id=farm_id, batch=batch, operation="upsert",
                                         fields=accepted, actor_id=user_id)
                else:
                    seq = None
                if conflicts:
                    result_status = "conflict" if not accepted else "merged"
                else:
                    result_status = "applied"
                result = {"op_id": str(operation.op_id), "status": result_status,
                          "entity_id": str(batch.id), "version": batch.version,
                          "change_seq": seq, "applied_fields": list(accepted), "conflicts": conflicts}
        applied = SyncOpApplied(op_id=operation.op_id, farm_id=farm_id, result=result)
        db.add(applied)
        db.flush()
        if result.get("conflicts"):
            db.add(SyncConflict(farm_id=farm_id, batch_id=operation.entity_id,
                                op_id=operation.op_id, fields=result["conflicts"]))
        return result
    except ValueError as exc:
        result = {"op_id": str(operation.op_id), "status": "rejected", "reason": str(exc)}
        db.add(SyncOpApplied(op_id=operation.op_id, farm_id=farm_id, result=result))
        db.flush()
        return result


@router.post("/push")
def push(payload: PushInput, request: Request, response: Response,
         db: Session = Depends(get_db)) -> dict[str, list[dict[str, Any]]]:
    user, session = current_user(request, response, db)
    _check_csrf(request, session)
    member = _member(db, payload.farm_id, user.id)
    results = [_apply_one(db, payload.farm_id, user.id, member.role, operation)
               for operation in payload.operations]
    db.commit()
    return {"results": results}


@router.get("/pull")
def pull(request: Request, response: Response, farm: UUID, cursor: int = Query(0, ge=0),
         limit: int = Query(200, ge=1, le=MAX_PAGE_SIZE),
         db: Session = Depends(get_db)) -> dict[str, Any]:
    user, _ = current_user(request, response, db)
    member = _member(db, farm, user.id)
    rows = db.scalars(select(ChangeLog).where(ChangeLog.farm_id == farm,
                        ChangeLog.change_seq > cursor).order_by(ChangeLog.change_seq).limit(limit + 1)).all()
    has_more = len(rows) > limit
    page = rows[:limit]
    items = []
    for row in page:
        if member.role == "worker" and not _worker_can_access(db, row.entity_id, user.id):
            continue
        items.append({"change_seq": row.change_seq, "entity": row.entity,
                      "entity_id": str(row.entity_id), "op": row.operation,
                      "fields": row.changed_fields, "version": row.version,
                      "updated_by": str(row.actor_id), "updated_at": row.created_at.isoformat()})
    next_cursor = page[-1].change_seq if page else cursor
    return {"items": items, "cursor": next_cursor, "has_more": has_more}
