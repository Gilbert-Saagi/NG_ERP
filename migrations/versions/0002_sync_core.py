"""Ordered, idempotent batch-header sync core."""
from alembic import op

from app.core import models
from app.core.db import Base

revision = "0002_sync_core"
down_revision = "0001_foundation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    tables = [models.BatchAccess.__table__, models.SyncOpApplied.__table__,
              models.ChangeLog.__table__, models.SyncConflict.__table__]
    Base.metadata.create_all(bind=op.get_bind(), tables=tables)


def downgrade() -> None:
    tables = [models.SyncConflict.__table__, models.ChangeLog.__table__,
              models.SyncOpApplied.__table__, models.BatchAccess.__table__]
    Base.metadata.drop_all(bind=op.get_bind(), tables=tables)
