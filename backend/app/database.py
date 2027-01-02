import os
from contextvars import ContextVar
from pathlib import Path

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, sessionmaker

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATABASE = ROOT / "data" / "gewulab.db"
DEFAULT_DATABASE.parent.mkdir(parents=True, exist_ok=True)
DATABASE_URL = os.getenv("GEWULAB_DATABASE_URL", f"sqlite:///{DEFAULT_DATABASE.as_posix()}")
engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False, "timeout": 15})


@event.listens_for(engine, "connect")
def configure_sqlite(connection, _):
    connection.execute("PRAGMA foreign_keys=ON")
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA busy_timeout=15000")


class Base(DeclarativeBase):
    pass


current_engine = ContextVar("current_engine", default=engine)
_sessions = sessionmaker(expire_on_commit=False)


def SessionLocal():
    return _sessions(bind=current_engine.get())


def session():
    with SessionLocal() as db:
        yield db
