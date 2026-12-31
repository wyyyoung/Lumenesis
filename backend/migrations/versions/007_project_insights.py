"""Local record scoring weights and feedback for each project."""
from alembic import op
import sqlalchemy as sa

revision = "007"
down_revision = "006"


def upgrade():
    op.create_table("project_insight_models",
                    sa.Column("project_id", sa.String(), sa.ForeignKey("projects.id"), primary_key=True),
                    sa.Column("version", sa.Integer(), nullable=False), sa.Column("weights", sa.JSON(), nullable=False),
                    sa.Column("bias", sa.Float(), nullable=False), sa.Column("feedback", sa.JSON(), nullable=False))


def downgrade():
    op.drop_table("project_insight_models")
