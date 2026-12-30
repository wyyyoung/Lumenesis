"""Project tracking, durable analysis queue and cited research reminders."""
from alembic import op
import sqlalchemy as sa

revision = "005"
down_revision = "004"


def upgrade():
    op.create_table("project_tracking", sa.Column("project_id", sa.String(), sa.ForeignKey("projects.id"), primary_key=True),
                    sa.Column("enabled", sa.Boolean(), nullable=False), sa.Column("focus", sa.Text(), nullable=False),
                    sa.Column("version", sa.Integer(), nullable=False), sa.Column("updated_at", sa.String(), nullable=False))
    op.create_table("analysis_jobs", sa.Column("id", sa.String(), primary_key=True),
                    sa.Column("workspace_id", sa.String(), sa.ForeignKey("workspaces.id"), nullable=False),
                    sa.Column("project_id", sa.String(), sa.ForeignKey("projects.id"), nullable=False),
                    sa.Column("record_id", sa.String(), sa.ForeignKey("records.id"), nullable=False),
                    *[sa.Column(name, sa.Integer(), nullable=False) for name in ["record_version", "tracking_version", "flow_version", "attempts"]],
                    *[sa.Column(name, sa.String(), nullable=False) for name in ["status", "token", "lease_until", "available_at", "scope_hash", "created_at", "updated_at"]],
                    sa.Column("inputs", sa.JSON(), nullable=False), sa.Column("result", sa.JSON(), nullable=False), sa.Column("error", sa.Text(), nullable=False),
                    sa.UniqueConstraint("record_id", "record_version", "tracking_version", "flow_version"))
    op.create_table("research_notifications", sa.Column("id", sa.String(), primary_key=True),
                    sa.Column("workspace_id", sa.String(), sa.ForeignKey("workspaces.id"), nullable=False),
                    sa.Column("project_id", sa.String(), sa.ForeignKey("projects.id"), nullable=False),
                    sa.Column("record_id", sa.String(), sa.ForeignKey("records.id"), nullable=False),
                    sa.Column("job_id", sa.String(), sa.ForeignKey("analysis_jobs.id"), nullable=False),
                    sa.Column("position", sa.Integer(), nullable=False),
                    *[sa.Column(name, sa.String(), nullable=False) for name in ["kind", "title", "status", "validity", "snoozed_until", "created_at"]],
                    *[sa.Column(name, sa.Text(), nullable=False) for name in ["reason", "limitations", "suggestion"]],
                    sa.Column("evidence", sa.JSON(), nullable=False), sa.UniqueConstraint("job_id", "position"))
    for table, columns in {"analysis_jobs": ["workspace_id", "project_id", "record_id", "status"], "research_notifications": ["workspace_id", "project_id", "record_id", "job_id"]}.items():
        for column in columns:
            op.create_index(f"ix_{table}_{column}", table, [column])
    op.create_table("analysis_worker_state", sa.Column("id", sa.String(), primary_key=True), sa.Column("heartbeat_at", sa.String(), nullable=False))


def downgrade():
    for table in ["analysis_worker_state", "research_notifications", "analysis_jobs", "project_tracking"]:
        op.drop_table(table)
