"""Store enabled farm sectors and per-worker access."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0004_farm_sectors_worker_access"
down_revision = "0003_shared_workspace"
branch_labels = None
depends_on = None

_ALL_SECTORS = '["broiler","breeder","layer","bsf","feed_mill","oil_refinery","flour_milling","warehouse","coffee","fertiliser","soap"]'


def _add_column_if_missing(table: str, column: sa.Column) -> None:
    names = {item["name"] for item in sa.inspect(op.get_bind()).get_columns(table)}
    if column.name not in names:
        op.add_column(table, column)


def upgrade() -> None:
    _add_column_if_missing("farms", sa.Column("sectors", postgresql.JSONB(), nullable=False,
                                                server_default=sa.text("'[]'::jsonb")))
    op.execute("UPDATE farms SET sectors = '" + _ALL_SECTORS + "'::jsonb")
    _add_column_if_missing("farm_members", sa.Column("sector_ids", postgresql.JSONB(), nullable=False,
                                                       server_default=sa.text("'[]'::jsonb")))
    _add_column_if_missing("farm_members", sa.Column("can_submit_reports", sa.Boolean(), nullable=False,
                                                       server_default=sa.false()))
    _add_column_if_missing("farm_members", sa.Column("can_view_money", sa.Boolean(), nullable=False,
                                                       server_default=sa.false()))
    _add_column_if_missing("farm_invites", sa.Column("sector_ids", postgresql.JSONB(), nullable=False,
                                                       server_default=sa.text("'[]'::jsonb")))
    _add_column_if_missing("farm_invites", sa.Column("can_submit_reports", sa.Boolean(), nullable=False,
                                                       server_default=sa.true()))
    _add_column_if_missing("farm_invites", sa.Column("can_view_money", sa.Boolean(), nullable=False,
                                                       server_default=sa.false()))
    op.execute("UPDATE farm_members AS member SET sector_ids = farm.sectors, can_submit_reports = true "
               "FROM farms AS farm WHERE member.farm_id = farm.id AND member.role = 'worker'")
    op.execute("UPDATE farm_invites AS invite SET sector_ids = farm.sectors "
               "FROM farms AS farm WHERE invite.farm_id = farm.id")


def downgrade() -> None:
    op.drop_column("farm_invites", "can_view_money")
    op.drop_column("farm_invites", "can_submit_reports")
    op.drop_column("farm_invites", "sector_ids")
    op.drop_column("farm_members", "can_view_money")
    op.drop_column("farm_members", "can_submit_reports")
    op.drop_column("farm_members", "sector_ids")
    op.drop_column("farms", "sectors")
