"""Local invitation-only trial. Run as a separate process, never in the main app."""
import argparse
import asyncio
from contextlib import AsyncExitStack, asynccontextmanager, suppress
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sys
from tempfile import TemporaryDirectory
import time

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event, update
from starlette.applications import Starlette
from starlette.datastructures import MutableHeaders
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse
from starlette.routing import Mount
from starlette.staticfiles import StaticFiles

HERE = Path(__file__).resolve().parent
BASE = HERE.parent
ROOT = BASE / ".runtime" / "trial"
UI = BASE / ".runtime" / "trial-ui"
EXAMPLE = BASE / "evaluation" / "34" / "research.db"
COOKIE = "gewulab_trial"
TTL = 12 * 3600


def invite(root):
    ticket = secrets.token_urlsafe(32)
    digest = hashlib.sha256(ticket.encode()).hexdigest()
    (root / digest).mkdir(mode=0o700, parents=True)
    return ticket


class Space:
    def __init__(self, path, example=False):
        from app.database import configure_sqlite

        if path.resolve() != path or (path.exists() and path.stat().st_nlink != 1):
            raise RuntimeError("请使用独立的试用数据库。")
        self.example = example
        if example and not path.exists():
            shutil.copyfile(EXAMPLE, path)
        self.engine = create_engine(f"sqlite:///{path.as_posix()}",
                                    connect_args={"check_same_thread": False, "timeout": 15})
        event.listen(self.engine, "connect", configure_sqlite)
        self.busy = 0
        self.resetting = False
        self.worker = None

    def start_worker(self):
        # asyncio copies the current workspace binding into the new task.
        from app import worker
        self.worker = asyncio.create_task(worker.main())

    async def close(self):
        if self.worker:
            self.worker.cancel()
            with suppress(asyncio.CancelledError):
                await self.worker
        self.engine.dispose()

    async def reset(self):
        # No requests or workers may write into this space while it is restored.
        self.resetting = True
        try:
            await self.close()
            with TemporaryDirectory() as directory:
                clean = Space(Path(directory).resolve() / "clean.db", example=True)
                try:
                    migrate(clean)
                    with clean.engine.connect() as src, self.engine.connect() as dst:
                        src.connection.driver_connection.backup(dst.connection.driver_connection)
                finally:
                    await clean.close()
        finally:
            if self.worker:
                self.start_worker()
            self.resetting = False


def migrate(space):
    from app.database import current_engine
    token = current_engine.set(space.engine)
    try:
        command.upgrade(Config(str(BASE / "backend" / "alembic.ini")), "head")
    finally:
        current_engine.reset(token)


@dataclass
class Login:
    account: str
    example: bool
    view: str
    expires: float


class Trial:
    def __init__(self, root, ui, allow_model):
        self.root = root
        self.allow_model = allow_model
        self.spaces = {}
        self.logins = {}
        self.assets = StaticFiles(directory=ui / "assets")
        bar = (HERE / "toolbar.html").read_text(encoding="utf-8")
        self.index = (ui / "index.html").read_text(encoding="utf-8").replace("<body>", "<body>" + bar, 1)
        self.login = (HERE / "login.html").read_text(encoding="utf-8")

    @asynccontextmanager
    async def lifespan(self, _):
        from app import llm
        from app.database import current_engine
        from app.main import app
        from app.models import Tracking
        from app.services import now

        if self.allow_model and not llm.configuration()["configured"]:
            raise RuntimeError("未配置试用模型。请检查配置，或取消 --allow-model 以离线启动。")
        async with AsyncExitStack() as stack:
            for folder in self.root.iterdir():
                if not re.fullmatch("[0-9a-f]{64}", folder.name) or not folder.is_dir():
                    continue
                for example in (False, True):
                    space = Space(folder / ("sample.db" if example else "personal.db"), example)
                    self.spaces[folder.name, example] = space
                    stack.push_async_callback(space.close)
                    migrate(space)
                    token = current_engine.set(space.engine)
                    try:
                        await stack.enter_async_context(app.router.lifespan_context(app))
                        if self.allow_model:
                            space.start_worker()
                        else:
                            # Offline edits must not be sent after a later online restart.
                            with space.engine.begin() as connection:
                                connection.execute(update(Tracking).where(Tracking.enabled.is_(True))
                                                   .values(enabled=False, version=Tracking.version + 1, updated_at=now()))
                    finally:
                        current_engine.reset(token)
            if not self.spaces:
                raise RuntimeError("请先生成评委邀请码。")
            yield

    def enter(self, account, example):
        now = time.monotonic()
        self.logins = {key: value for key, value in self.logins.items() if value.expires > now}
        sid = secrets.token_urlsafe(32)
        self.logins[sid] = Login(account, example, secrets.token_urlsafe(24), now + TTL)
        response = RedirectResponse("/projects", 303)
        response.set_cookie(COOKIE, sid, max_age=TTL, httponly=True, samesite="strict")
        return response

    async def __call__(self, scope, receive, send):
        from app.database import current_engine

        async def no_cache(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["cache-control"] = "no-store"
                headers["x-frame-options"] = "DENY"
                headers["referrer-policy"] = "same-origin"
            await send(message)

        req = Request(scope, receive)
        path = req.url.path
        sid = req.cookies.get(COOKIE, "")
        login = self.logins.get(sid)
        if login and login.expires <= time.monotonic():
            self.logins.pop(sid)
            login = None
        api = path.startswith("/api/")
        if req.method not in ("GET", "HEAD") and req.headers.get("origin") != str(req.base_url).rstrip("/"):
            response = JSONResponse({"detail": "请从试用页提交。"}, 403)
        elif path == "/trial/login" and req.method == "GET" and login:
            response = RedirectResponse("/", 303)
        elif path == "/trial/login":
            error = ""
            if req.method == "POST":
                code = str((await req.form()).get("code", "")).strip()
                digest = hashlib.sha256(code.encode()).hexdigest()
                if (digest, False) in self.spaces:
                    self.logins.pop(sid, None)
                    return await self.enter(digest, False)(scope, receive, no_cache)
                error = "邀请码无效，请核对后重试。"
            notice = ("模型已启用。授权跟进、发送消息或发起方案分析时，所选资料会发给配置的模型服务。"
                      if self.allow_model else "当前为离线试用，模型与自动跟进已关闭。")
            html = self.login.replace("{{notice}}", notice).replace("{{error}}", error)
            response = HTMLResponse(html, 401 if error else 200)
        elif not login:
            response = JSONResponse({"detail": "请重新登录。"}, 401) if api else RedirectResponse("/trial/login", 303)
        else:
            space = self.spaces[login.account, login.example]
            token = current_engine.set(space.engine)
            try:
                if space.resetting:
                    response = JSONResponse({"detail": "正在恢复示例，请稍后再试。"}, 409)
                elif path == "/trial/action" and req.method == "POST":
                    response = await self.action(req, sid, login, space)
                elif api:
                    space.busy += 1
                    try:
                        return await self.api(req, no_cache, login, space)
                    finally:
                        space.busy -= 1
                elif path.startswith("/assets/"):
                    return await self.assets(dict(scope, path=path[7:]), receive, no_cache)
                else:
                    html = self.index.replace("{{view}}", login.view)
                    html = html.replace("{{example}}", "yes" if space.example else "no")
                    response = HTMLResponse(html.replace("{{model}}", "模型已启用" if self.allow_model else "离线"))
            finally:
                current_engine.reset(token)
        await response(scope, receive, no_cache)

    async def api(self, req, send, login, space):
        from app.main import app

        path = req.url.path.rstrip("/")
        file_link = req.method == "GET" and path.endswith("/file")
        receive = req.receive
        if not file_link and req.headers.get("x-trial-view") != login.view:
            response = JSONResponse({"detail": "试用空间已变更，请刷新。"}, 401)
        elif space.example and path == "/api/v1/projects" and req.method == "POST":
            response = JSONResponse({"detail": "请切换到「我的空间」新建课题，以免重置示例时丢失。"}, 409)
        else:
            # Pause is permitted offline, but enabling automatic transmission is not.
            if not self.allow_model and req.method == "PATCH" and path.endswith("/tracking"):
                try:
                    settings = await req.json()
                except (json.JSONDecodeError, UnicodeError):
                    settings = None
                if not isinstance(settings, dict) or settings.get("enabled") is not False:
                    response = JSONResponse({"detail": "当前为离线试用，暂不能开启模型跟进。"}, 409)
                    return await response(req.scope, receive, send)

                async def receive():
                    return {"type": "http.request", "body": await req.body()}

            return await app(req.scope, receive, send)
        await response(req.scope, receive, send)

    async def action(self, req, sid, login, space):
        form = await req.form()
        if form.get("view") != login.view or sid not in self.logins:
            return RedirectResponse("/", 303)
        action = form.get("action")
        if action == "reset" and space.example:
            if space.busy or space.resetting:
                return HTMLResponse('<meta charset="utf-8">示例正在处理中，请稍后再试。<a href="/projects">返回</a>', 409)
            await space.reset()
            for key, active in list(self.logins.items()):
                if active.account == login.account and active.example:
                    self.logins.pop(key)
            return self.enter(login.account, True)
        if action == "switch":
            self.logins.pop(sid)
            return self.enter(login.account, not space.example)
        if action == "logout":
            self.logins.pop(sid)
            response = RedirectResponse("/trial/login", 303)
            response.delete_cookie(COOKIE)
            return response
        return JSONResponse({"detail": "当前空间不支持该操作。"}, 400)


def build(root=ROOT, ui=UI, allow_model=False):
    # Fail closed if a request or background task ever loses its engine binding.
    os.environ["GEWULAB_DATABASE_URL"] = "sqlite://"
    if not allow_model:
        os.environ.update(LLM_BASE_URL="offline", LLM_MODEL="本地试用（离线）", LLM_API_KEY="", DASHSCOPE_API_KEY="")
    if str(BASE / "backend") not in sys.path:
        sys.path.insert(0, str(BASE / "backend"))
    gateway = Trial(root, ui, allow_model)
    app = Starlette(routes=[Mount("/", app=gateway)], lifespan=gateway.lifespan)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="格物初赛独立试用")
    parser.add_argument("command", choices=["invite", "serve"])
    parser.add_argument("--port", type=int, default=5183)
    parser.add_argument("--allow-model", action="store_true")
    args = parser.parse_args()
    if args.command == "invite":
        print(invite(ROOT))
    else:
        import uvicorn
        if not ROOT.is_dir():
            raise SystemExit("请先运行 trial/server.py invite 创建邀请码。")
        if not (UI / "index.html").is_file():
            raise SystemExit("请先按 trial/README.md 构建试用前端。")
        uvicorn.run(build(allow_model=args.allow_model), host="127.0.0.1", port=args.port,
                    proxy_headers=False, access_log=False)
