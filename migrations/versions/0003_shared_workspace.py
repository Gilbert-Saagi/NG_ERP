"""Shared farm workspace records and invitation codes."""
from alembic import op

from app.core import models

revision = "0003_shared_workspace"
down_revision = "0002_sync_core"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    models.FarmInvite.__table__.create(bind=bind, checkfirst=True)
    models.WorkspaceRecord.__table__.create(bind=bind, checkfirst=True)


def downgrade() -> None:
    bind = op.get_bind()
    models.WorkspaceRecord.__table__.drop(bind=bind, checkfirst=True)
    models.FarmInvite.__table__.drop(bind=bind, checkfirst=True)
