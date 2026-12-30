"""Remember the active conversation in the local workspace."""
from alembic import op
import sqlalchemy as sa

revision = "004"
down_revision = "003"


def upgrade():
    op.create_table("assistant_state",
                    sa.Column("workspace_id", sa.String(), sa.ForeignKey("workspaces.id"), primary_key=True),
                    sa.Column("conversation_id", sa.String(), sa.ForeignKey("conversations.id"), nullable=True))


def downgrade():
    op.drop_table("assistant_state")
