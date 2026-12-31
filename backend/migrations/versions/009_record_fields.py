"""Custom record fields and causal links within a project."""
from alembic import op
import sqlalchemy as sa

revision = "009"
down_revision = "008"


def upgrade():
    for table in ("records", "record_templates"):
        op.add_column(table, sa.Column("fields", sa.JSON(), nullable=False, server_default="[]"))
    op.add_column("records", sa.Column("predecessor_ids", sa.JSON(), nullable=False, server_default="[]"))


def downgrade():
    op.drop_column("records", "predecessor_ids")
    for table in ("records", "record_templates"):
        op.drop_column(table, "fields")
