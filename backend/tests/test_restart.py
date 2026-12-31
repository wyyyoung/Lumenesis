import os
from pathlib import Path
import socket
import subprocess
import sys
import time
from uuid import uuid4

import httpx


def test_records_survive_backend_process_restart(tmp_path):
    backend = Path(__file__).resolve().parents[1]
    environment = {**os.environ, "GEWULAB_DATABASE_URL": f"sqlite:///{(tmp_path / 'restart.db').as_posix()}"}
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=backend, env=environment, check=True, capture_output=True)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}/api/v1"

    def start():
        process = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
                                   cwd=backend, env=environment, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(60):
                if process.poll() is not None:
                    raise RuntimeError("Test backend exited")
                try:
                    if httpx.get(origin + "/health", timeout=1, trust_env=False).status_code == 200:
                        return process
                except httpx.HTTPError:
                    pass
                time.sleep(0.2)
            raise RuntimeError("Test backend did not start")
        except BaseException:
            process.terminate()
            process.wait(timeout=10)
            raise

    process = start()
    try:
        with httpx.Client(base_url=origin, trust_env=False) as api:
            project = api.post("/projects", json={"request_id": str(uuid4()), "name": "持久化验证课题", "goal": "重启后读回"}).json()
            record = api.post("/records", json={"request_id": str(uuid4()), "title": "持久化验证记录", "project_id": project["id"],
                                               "experiment_date": "2026-12-30", "results": "43%"}).json()
            template = api.post("/record-templates", json={"request_id": str(uuid4()), "name": "观察表", "conditions": "温度"}).json()
            insights = "/projects/" + project["id"] + "/insights"
            corrected = api.patch(insights + "/" + record["id"], json={"expected_version": 1, "expected_model_version": 1,
                                  "expected_project_version": 1, "score": 83}).json()
            assert corrected["items"][0]["manual_score"] == 83
            library = "/projects/" + project["id"] + "/literature"
            paper = api.post(library, files={"file": ("test.txt", b"Surface tension of ethanol.")}).json()
            conversation = api.post("/assistant/conversations", json={"request_id": str(uuid4())}).json()
        process.terminate()
        process.wait(timeout=10)
        process = start()
        with httpx.Client(base_url=origin, trust_env=False) as api:
            assert api.get("/projects/" + project["id"]).json()["goal"] == "重启后读回"
            restored = api.get("/records/" + record["id"]).json()
            assert restored["results"] == "43%" and restored["project_id"] == project["id"]
            assert len(api.get("/records/" + record["id"] + "/revisions").json()) == 1
            assert api.get("/record-templates").json() == [template]
            assert api.get(insights).json() == corrected
            assert api.get(library + "/" + paper["id"] + "/file").content == b"Surface tension of ethanol."
            assert api.get(library + "/search", params={"q": "表面张力"}).json()[0]["paper_id"] == paper["id"]
            assert api.get("/assistant/resume").json()["conversation_id"] == conversation["id"]
    finally:
        process.terminate()
        process.wait(timeout=10)
