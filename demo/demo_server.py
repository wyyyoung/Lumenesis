"""Serve the demo workspace or its worker, isolated from the main workspace."""
import asyncio
import os
from pathlib import Path
import shutil
import sys

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent
SNAPSHOTS = {
    "research": (PROJECT / "evaluation" / "34" / "research.db", "research-34.db", 5182),
    "four": (HERE / "four-projects.db", "four-offline.db", 5197),
    "full": (HERE / "gewulab-current-20270102.db", "full-offline.db", 5198),
}
RESEARCH = SNAPSHOTS.get(sys.argv[1]) if len(sys.argv) == 2 else None
DATABASE = PROJECT / ".runtime" / RESEARCH[1] if RESEARCH else HERE / "runtime" / "demo.db"
DIST = PROJECT / ".runtime" / "research-ui" if RESEARCH else PROJECT / "frontend" / "dist"

LINK = """
<style>
  .topbar .top-actions { margin-right: 152px }
  .demo-link { position:absolute; top:15px; right:28px; z-index:5; color:#126570;
    font:500 13px/32px "Segoe UI","Microsoft YaHei",sans-serif; text-align:center;
    background:#e3fafd; border:1px solid #a3dee9; border-radius:9px; padding:0 12px }
  .demo-link:hover { color:white; background:#087985 }
  @media (max-width:700px) {
    .topbar .top-actions { margin-right:0 }
    .demo-link { position:static; display:block; border-radius:0 }
    .assistant-app .main-shell { height:calc(100dvh - 34px) }
  }
</style>
"""
LINK += ('<a class="demo-link" href="/projects">案例库 · 离线</a>' if RESEARCH else
         '<a class="demo-link" href="/demo/">演示库 · 文献与数据</a>')


def demo_app():
    if __name__ != "__main__":
        raise RuntimeError("Run demo_server.py api to load the isolated environment.")
    from fastapi.responses import HTMLResponse
    from fastapi.staticfiles import StaticFiles
    from app.main import app

    index = (DIST / "index.html").read_text(encoding="utf-8").replace("<body>", "<body>" + LINK, 1)
    app.mount("/assets", StaticFiles(directory=DIST / "assets"))
    if not RESEARCH:
        app.mount("/demo", StaticFiles(directory=HERE / "public", html=True))

    async def workspace():
        return HTMLResponse(index)

    for path in ("/", "/projects", "/projects/{id}", "/records", "/records/{id}", "/data", "/assistant", "/assistant/{id}"):
        app.add_api_route(path, workspace, methods=["GET", "HEAD"], include_in_schema=False)
    return app


if __name__ == "__main__":
    if RESEARCH:
        if not (DIST / "index.html").is_file():
            raise SystemExit("Run npm.cmd --prefix frontend run build -- --outDir ../.runtime/research-ui first.")
        if not DATABASE.exists():
            with RESEARCH[0].open("rb") as source, DATABASE.open("xb") as target:
                shutil.copyfileobj(source, target)
    if not DATABASE.is_file() or DATABASE.resolve() != DATABASE or DATABASE.stat().st_nlink != 1:
        raise SystemExit(f"Expected an independent database at {DATABASE}.")
    # Both processes must select the demo database before importing any app module.
    os.environ["GEWULAB_DATABASE_URL"] = f"sqlite:///file:{DATABASE.as_posix()}?mode=rw&uri=true"
    os.environ["LLM_BASE_URL"] = "offline"
    os.environ["LLM_MODEL"] = "本地演示（离线）"
    os.environ["LLM_API_KEY"] = os.environ["DASHSCOPE_API_KEY"] = ""
    sys.path.insert(0, str(PROJECT / "backend"))

    if RESEARCH or sys.argv[1:] == ["upgrade"]:
        from alembic import command
        from alembic.config import Config

        os.chdir(PROJECT / "backend")
        command.upgrade(Config("alembic.ini"), "head")
    if sys.argv[1:] == ["worker"]:
        from app.worker import main

        asyncio.run(main())
    elif RESEARCH or sys.argv[1:] == ["api"]:
        import uvicorn

        uvicorn.run(demo_app(), host="127.0.0.1", port=RESEARCH[2] if RESEARCH else 5181)
    elif sys.argv[1:] != ["upgrade"]:
        raise SystemExit("Usage: demo_server.py upgrade | api | worker | research | four | full")
