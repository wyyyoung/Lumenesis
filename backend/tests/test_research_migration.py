"""Run against a disposable copy, including a v010 job with a child notification."""
from pathlib import Path
import shutil

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event

from app.database import current_engine, configure_sqlite


def test_notices_and_case_data_survive_upgrade(tmp_path):
    root = Path(__file__).resolve().parents[2]
    path = tmp_path / "migration.db"
    shutil.copyfile(root / "evaluation/34/research.db", path)
    engine = create_engine("sqlite:///" + path.as_posix())
    event.listen(engine, "connect", configure_sqlite)
    token = current_engine.set(engine)
    cfg = Config(str(root / "backend/alembic.ini"))
    cfg.set_main_option("script_location", str(root / "backend/migrations"))
    try:
        with engine.begin() as db:
            def rows(conn):
                return conn.exec_driver_sql("SELECT id, version, fields FROM records ORDER BY id").all()
            before = rows(db)
            db.exec_driver_sql("""INSERT INTO analysis_jobs
              SELECT 'job',workspace_id,project_id,id,version,1,1,1,'succeeded','','','','','now','now','{}','{}',''
              FROM records LIMIT 1""")
            db.exec_driver_sql("""INSERT INTO research_notifications
              SELECT 'notice',workspace_id,project_id,id,'job',0,'goal_gap','旧提醒','依据','限制','建议',
              'read','valid','','now','[]' FROM records LIMIT 1""")
        command.upgrade(cfg, "head")
        with engine.connect() as db:
            assert rows(db) == before
            assert db.exec_driver_sql("PRAGMA foreign_key_check").all() == []
            assert db.exec_driver_sql("SELECT title FROM research_notifications").scalar_one() == "旧提醒"
            assert db.exec_driver_sql("SELECT reason FROM analysis_jobs").scalar_one() == "submit"
        command.downgrade(cfg, "010")
        with engine.connect() as db:
            assert rows(db) == before
            assert db.exec_driver_sql("SELECT job_id FROM research_notifications").scalar_one() == "job"
    finally:
        current_engine.reset(token)
        engine.dispose()
