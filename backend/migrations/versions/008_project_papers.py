"""Store uploaded documents and their page-local search passages."""
from alembic import op
import sqlalchemy as sa

revision = "008"
down_revision = "007"


def upgrade():
    op.create_table("project_papers", sa.Column("id", sa.String(), primary_key=True),
                    sa.Column("project_id", sa.String(), sa.ForeignKey("projects.id"), nullable=False),
                    sa.Column("digest", sa.String(64), nullable=False), sa.Column("title", sa.String(240), nullable=False),
                    sa.Column("filename", sa.String(255), nullable=False), sa.Column("pages", sa.Integer(), nullable=False),
                    sa.Column("size_bytes", sa.Integer(), nullable=False), sa.Column("created_at", sa.String(), nullable=False),
                    sa.Column("content", sa.LargeBinary(), nullable=False), sa.Column("chunks", sa.JSON(), nullable=False),
                    sa.UniqueConstraint("project_id", "digest"))


def downgrade():
    op.drop_table("project_papers")
