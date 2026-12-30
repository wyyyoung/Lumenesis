"""Stable message order independent of clock resolution."""
from alembic import op
import sqlalchemy as sa

revision = "003"
down_revision = "002"


def upgrade():
    op.add_column("chat_messages", sa.Column("position", sa.Integer(), nullable=False, server_default="0"))
    connection = op.get_bind()
    conversations = connection.execute(sa.text("SELECT DISTINCT conversation_id FROM chat_messages")).scalars().all()
    for identifier in conversations:
        rows = connection.execute(sa.text("SELECT id,request_id,created_at,role FROM chat_messages WHERE conversation_id=:id"), {"id": identifier}).mappings().all()
        turns = {}
        for row in rows:
            turns.setdefault(row["request_id"], []).append(row)
        ordered = sorted(turns.values(), key=lambda group: min(row["created_at"] for row in group))
        position = 0
        for group in ordered:
            for row in sorted(group, key=lambda item: item["role"] != "user"):
                position += 1
                connection.execute(sa.text("UPDATE chat_messages SET position=:position WHERE id=:id"), {"position": position, "id": row["id"]})
    op.create_index("uq_chat_message_position", "chat_messages", ["conversation_id", "position"], unique=True)


def downgrade():
    op.drop_index("uq_chat_message_position", table_name="chat_messages")
    with op.batch_alter_table("chat_messages") as batch:
        batch.drop_column("position")
