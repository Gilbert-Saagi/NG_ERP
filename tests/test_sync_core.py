from datetime import UTC, datetime

import docker
import pytest
from docker.errors import DockerException
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from testcontainers.community.postgres import PostgresContainer

from app.core.db import Base
from app.core.ids import uuid7
from app.core.models import ChangeLog, Farm, FarmMember, SyncConflict, User
from app.kernel.sync import SyncOperation, _apply_one


@pytest.fixture(scope="module")
def pg_engine():
    try:
        docker.from_env().ping()
    except DockerException as exc:
        pytest.skip(f"A running Docker daemon is required for PostgreSQL integration tests: {exc}")
    with PostgresContainer("postgres:16-alpine") as postgres:
        url = postgres.get_connection_url().replace("postgresql+psycopg2://", "postgresql+psycopg://")
        url = url.replace("postgresql://", "postgresql+psycopg://")
        engine = create_engine(url)
        Base.metadata.create_all(engine)
        yield engine
        Base.metadata.drop_all(engine)
        engine.dispose()


def _operation(op_id, batch_id, base_version, fields):
    return SyncOperation(op_id=op_id, entity="batch", entity_id=batch_id, op="upsert",
                         fields=fields, base_version=base_version, client_ts=datetime.now(UTC))


def test_push_is_idempotent_and_merges_non_overlapping_fields(pg_engine):
    with Session(pg_engine, expire_on_commit=False) as db:
        user = User(display_name="Farm owner", password_hash="test")
        farm = Farm(name="Test farm")
        db.add_all([user, farm])
        db.flush()
        db.add(FarmMember(farm_id=farm.id, user_id=user.id, role="owner"))
        db.commit()

        batch_id = uuid7()
        create = _operation(uuid7(), batch_id, 0, {"batch_type": "broiler", "name": "Batch A"})
        first = _apply_one(db, farm.id, user.id, "owner", create)
        db.commit()
        assert first["status"] == "applied"
        assert _apply_one(db, farm.id, user.id, "owner", create) == first
        db.commit()

        rename = _operation(uuid7(), batch_id, 1, {"name": "Batch A1"})
        assert _apply_one(db, farm.id, user.id, "owner", rename)["status"] == "applied"
        db.commit()

        conflicting_rename = _operation(uuid7(), batch_id, 1, {"name": "Batch A2"})
        conflict = _apply_one(db, farm.id, user.id, "owner", conflicting_rename)
        db.commit()
        assert conflict["status"] == "conflict"
        assert "name" in conflict["conflicts"]

        add_farmer = _operation(uuid7(), batch_id, 1, {"farmer_name": "Amina"})
        merged = _apply_one(db, farm.id, user.id, "owner", add_farmer)
        db.commit()
        assert merged["status"] == "applied"

        changes = db.scalars(select(ChangeLog).where(ChangeLog.farm_id == farm.id)
                             .order_by(ChangeLog.change_seq)).all()
        assert [row.change_seq for row in changes] == [1, 2, 3]
        conflicts = db.scalars(select(SyncConflict).where(SyncConflict.batch_id == batch_id)).all()
        assert len(conflicts) == 1
