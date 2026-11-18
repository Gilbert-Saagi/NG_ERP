"""Foundation: accounts, farm membership, sessions, batch header."""
from alembic import op

from app.core import models
from app.core.db import Base

revision = "0001_foundation"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    tables = [models.User.__table__, models.Farm.__table__, models.FarmMember.__table__,
              models.UserSession.__table__, models.PasswordReset.__table__, models.Batch.__table__]
    Base.metadata.create_all(bind=op.get_bind(), tables=tables)


def downgrade() -> None:
    tables = [models.Batch.__table__, models.PasswordReset.__table__, models.UserSession.__table__,
              models.FarmMember.__table__, models.Farm.__table__, models.User.__table__]
    Base.metadata.drop_all(bind=op.get_bind(), tables=tables)
