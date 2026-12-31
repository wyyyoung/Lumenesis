"""Workspace record templates."""
from alembic import op
import sqlalchemy as sa

revision = "006"
down_revision = "005"


def upgrade():
    op.create_table("record_templates", sa.Column("id", sa.String(), primary_key=True),
                    sa.Column("workspace_id", sa.String(), sa.ForeignKey("workspaces.id"), nullable=False),
                    sa.Column("name", sa.String(80), nullable=False), sa.Column("kind", sa.String(), nullable=False),
                    sa.Column("body", sa.JSON(), nullable=False),
                    *[sa.Column(name, sa.Text(), nullable=False) for name in ["conditions", "results", "thoughts", "next_steps"]],
                    sa.Column("created_at", sa.String(), nullable=False), sa.UniqueConstraint("workspace_id", "name"))


def downgrade():
    op.drop_table("record_templates")
