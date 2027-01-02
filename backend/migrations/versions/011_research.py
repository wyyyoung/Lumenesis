"""Submission-time context, verified links and dependency-aware rechecks."""
from alembic import op
import sqlalchemy as sa

revision = "011"
down_revision = "010"
keys = ["record_id", "record_version", "tracking_version", "flow_version"]


def change_jobs(upgrade):
    # SQLite rebuilds the parent table. Keep the child rows inside the same
    # transaction, without disabling foreign key checks on the connection.
    op.execute("CREATE TEMP TABLE saved_notices AS SELECT * FROM research_notifications")
    op.execute("DELETE FROM research_notifications")
    with op.batch_alter_table("analysis_jobs", naming_convention={"uq": "uq_job"}) as batch:
        batch.drop_constraint("uq_job" if upgrade else "uq_research_trigger", type_="unique")
        if upgrade:
            batch.add_column(sa.Column("reason", sa.String(), nullable=False, server_default="submit"))
        else:
            batch.drop_column("reason")
        batch.create_unique_constraint("uq_research_trigger" if upgrade else "uq_job",
                                       keys + (["reason"] if upgrade else []))
    op.execute("INSERT INTO research_notifications SELECT * FROM saved_notices")
    op.execute("DROP TABLE saved_notices")


def upgrade():
    change_jobs(True)
    op.add_column("project_tracking", sa.Column("stopped", sa.Boolean(), nullable=False, server_default="0"))
    op.create_table("research_entries",
                    sa.Column("record_id", sa.String(), sa.ForeignKey("records.id"), primary_key=True),
                    sa.Column("version", sa.Integer(), primary_key=True),
                    sa.Column("project_id", sa.String(), sa.ForeignKey("projects.id"), nullable=False, index=True),
                    sa.Column("basis", sa.JSON(), nullable=False),
                    sa.Column("facts", sa.JSON(), nullable=False),
                    sa.Column("submitted_at", sa.String(), nullable=False))
    op.create_table("research_links", sa.Column("id", sa.String(), primary_key=True),
                    sa.Column("project_id", sa.String(), sa.ForeignKey("projects.id"), nullable=False, index=True),
                    sa.Column("source", sa.JSON(), nullable=False), sa.Column("target", sa.JSON(), nullable=False),
                    *[sa.Column(k, sa.String(), nullable=False) for k in ("kind", "confirmed_at", "removed_at")])


def downgrade():
    duplicates = op.get_bind().scalar(sa.text(
        "SELECT 1 FROM analysis_jobs GROUP BY record_id, record_version, tracking_version, flow_version "
        "HAVING COUNT(*) > 1 LIMIT 1"))
    if duplicates:
        raise RuntimeError("当前库包含多次复核，旧版本不支持。请使用升级前备份。")
    change_jobs(False)
    op.drop_column("project_tracking", "stopped")
    op.drop_table("research_links")
    op.drop_table("research_entries")
