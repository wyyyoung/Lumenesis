"""Persistent conversations, message status and versioned source snapshots."""
from alembic import op
import sqlalchemy as sa

revision = "002"
down_revision = "001"


def upgrade():
    op.create_table("conversations", sa.Column("id", sa.String(), primary_key=True),
                    sa.Column("workspace_id", sa.String(), sa.ForeignKey("workspaces.id"), nullable=False),
                    sa.Column("title", sa.String(160), nullable=False), sa.Column("created_at", sa.String(), nullable=False),
                    sa.Column("updated_at", sa.String(), nullable=False))
    op.create_index("ix_conversations_workspace_id", "conversations", ["workspace_id"])
    op.create_table("chat_messages", sa.Column("id", sa.String(), primary_key=True),
                    sa.Column("conversation_id", sa.String(), sa.ForeignKey("conversations.id"), nullable=False),
                    sa.Column("request_id", sa.String(), nullable=False), sa.Column("request_hash", sa.String(), nullable=False),
                    sa.Column("role", sa.String(), nullable=False), sa.Column("content", sa.Text(), nullable=False),
                    sa.Column("sources", sa.JSON(), nullable=False), sa.Column("status", sa.String(), nullable=False),
                    sa.Column("error", sa.Text(), nullable=False), sa.Column("created_at", sa.String(), nullable=False),
                    sa.UniqueConstraint("conversation_id", "request_id", "role"))
    op.create_index("ix_chat_messages_conversation_id", "chat_messages", ["conversation_id"])


def downgrade():
    op.drop_table("chat_messages")
    op.drop_table("conversations")
