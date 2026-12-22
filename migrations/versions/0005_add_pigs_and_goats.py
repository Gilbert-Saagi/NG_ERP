"""Enable pigs and goats as independently selectable farm sectors."""
from alembic import op

revision = "0005_pigs_and_goats"
down_revision = "0004_farm_sectors_worker_access"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("UPDATE farms SET sectors = sectors || '[\"pig\"]'::jsonb WHERE NOT (sectors ? 'pig')")
    op.execute("UPDATE farms SET sectors = sectors || '[\"goat\"]'::jsonb WHERE NOT (sectors ? 'goat')")


def downgrade() -> None:
    op.execute("UPDATE farms SET sectors = sectors - 'pig' - 'goat'")
