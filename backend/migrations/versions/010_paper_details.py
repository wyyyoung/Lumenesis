"""Keep paper overview and original source alongside indexed files."""
from alembic import op
import sqlalchemy as sa

revision = "010"
down_revision = "009"


def upgrade():
    op.add_column("project_papers", sa.Column("details", sa.JSON(), nullable=False, server_default="{}"))


def downgrade():
    op.drop_column("project_papers", "details")
