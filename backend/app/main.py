from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError

from .database import SessionLocal
from .models import Workspace, WORKSPACE_ID
from . import analysis, assistant, dashboard, insights, literature, projects, record_templates, records
from . import calculations, decisions, questions, research_state


@asynccontextmanager
async def lifespan(app):
    with SessionLocal() as db:
        if not db.get(Workspace, WORKSPACE_ID):
            db.add(Workspace(id=WORKSPACE_ID, name="我的科研空间"))
            db.commit()
        assistant.recover_interrupted(db)
    yield


app = FastAPI(title="格物 · 本地科研工作区", lifespan=lifespan)
for router in [dashboard.router, projects.router, records.router, record_templates.router, insights.router, literature.router,
               assistant.router, analysis.router, calculations.router, decisions.router, questions.router, research_state.router]:
    app.include_router(router, prefix="/api/v1")


@app.exception_handler(OperationalError)
async def storage_error(request: Request, error: OperationalError):
    return JSONResponse(status_code=503, content={"detail": "存储暂时繁忙，请稍后重试。"})
