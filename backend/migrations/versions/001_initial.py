"""Local workspace, projects, records and immutable revisions."""
from alembic import op
import sqlalchemy as sa

revision = "001"
down_revision = None


def upgrade():
    op.create_table("workspaces", sa.Column("id", sa.String(), primary_key=True), sa.Column("name", sa.String(), nullable=False))
    common = lambda: [sa.Column("workspace_id", sa.String(), sa.ForeignKey("workspaces.id"), nullable=False),
                      sa.Column("version", sa.Integer(), nullable=False), sa.Column("created_at", sa.String(), nullable=False),
                      sa.Column("updated_at", sa.String(), nullable=False)]
    op.create_table("projects", sa.Column("id", sa.String(), primary_key=True), *common(),
                    sa.Column("name", sa.String(160), nullable=False), sa.Column("description", sa.Text(), nullable=False),
                    sa.Column("goal", sa.Text(), nullable=False), sa.Column("criteria", sa.Text(), nullable=False), sa.Column("status", sa.String(), nullable=False))
    op.create_table("records", sa.Column("id", sa.String(), primary_key=True), *common(),
                    sa.Column("project_id", sa.String(), sa.ForeignKey("projects.id")), sa.Column("title", sa.String(200), nullable=False),
                    sa.Column("experiment_date", sa.String(), nullable=False), sa.Column("kind", sa.String(), nullable=False),
                    sa.Column("body", sa.JSON(), nullable=False), sa.Column("plain_text", sa.Text(), nullable=False),
                    sa.Column("conditions", sa.Text(), nullable=False), sa.Column("results", sa.Text(), nullable=False),
                    sa.Column("thoughts", sa.Text(), nullable=False), sa.Column("next_steps", sa.Text(), nullable=False),
                    sa.Column("status", sa.String(), nullable=False))
    op.create_table("record_revisions", sa.Column("id", sa.String(), primary_key=True),
                    sa.Column("record_id", sa.String(), sa.ForeignKey("records.id"), nullable=False),
                    sa.Column("version", sa.Integer(), nullable=False), sa.Column("snapshot", sa.JSON(), nullable=False),
                    sa.Column("action", sa.String(), nullable=False), sa.Column("created_at", sa.String(), nullable=False),
                    sa.UniqueConstraint("record_id", "version"))
    op.create_table("operations", sa.Column("id", sa.String(), primary_key=True),
                    sa.Column("fingerprint", sa.String(), nullable=False), sa.Column("response", sa.JSON(), nullable=False))
    for table, columns in {"projects": ["workspace_id"], "records": ["workspace_id", "project_id", "experiment_date"], "record_revisions": ["record_id"]}.items():
        for column in columns:
            op.create_index(f"ix_{table}_{column}", table, [column])


def downgrade():
    for table in ["operations", "record_revisions", "records", "projects", "workspaces"]:
        op.drop_table(table)
