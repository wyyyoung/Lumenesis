"""格物 J 课题分段准备工具，用于本机项目库或独立演示库。

在本目录运行 python prepare.py 00 --case J --run take01
默认仅打印所选阶段的本地内容。明确加 --apply 才连接本机 API。
00 在跟进关闭时提交背景记录。01、02、03 只建草稿，后续提交由本人完成。
请勿在 00 导入期间开启跟进。此工具不启用跟进、不调用模型、不改写记录。
"""

import argparse
import json
import re
import sys
import uuid
from datetime import date
from http.client import HTTPConnection, HTTPException
from pathlib import Path


DATA = Path(__file__).resolve().parent.parent / "数据" / "分段"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def load_case(code, phase, tag):
    """只读取到当前阶段，避免把后续结果提前送入课题。"""
    folder = DATA / code
    project = read_json(folder / "project.json")
    project["name"] = project["name"].strip()
    if code != "J" or tag != "take01":
        project["name"] += " · " + tag + " · v10"
    if len(project["name"]) > 160:
        raise ValueError("课题名过长，请缩短场次名。")
    rows = []
    titles, keys = set(), set()
    for number in range(int(phase) + 1):
        step = f"{number:02d}"
        batch = read_json(folder / (step + ".json"))
        if not isinstance(batch, list) or not batch:
            raise ValueError(f"{step} 缺少记录。")
        for row in batch:
            key, links, content = row["source_key"], row["links"], row["content"]
            title = content["title"]
            if row["synthetic"] is not True or row["project"] != code or row["phase"] != step:
                raise ValueError(f"{key} 的来源标记、课题或阶段不符。")
            if not key or key in keys or not title.strip() or title != title.strip() or title in titles:
                raise ValueError(f"{key} 的编号或标题无效、重复。")
            if not isinstance(links, list) or len(set(links)) != len(links) or not set(links) <= keys:
                raise ValueError(f"{key} 的前序引用无效，请核对记录顺序。")
            if {"project_id", "predecessor_ids", "request_id"} & content.keys():
                raise ValueError(f"{key} 不能预填服务器标识。")
            date.fromisoformat(content["experiment_date"])
            titles.add(title)
            keys.add(key)
            rows.append(row)
    return project, rows, batch


def local_request(port, method, path, body=None):
    # 限本机固定路由，不使用代理，也不追随重定向。
    conn = HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        payload = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
        conn.request(method, "/api/v1" + path, payload, {"Content-Type": "application/json"})
        response = conn.getresponse()
        data = response.read()
        if response.status not in (200, 201):
            detail = data.decode("utf-8", "replace")[:300]
            raise RuntimeError(f"{method} {path} 返回 HTTP {response.status}。{detail}")
        return json.loads(data)
    finally:
        conn.close()


def matches(actual, expected):
    return all(actual.get(k) == v for k, v in expected.items())


def apply_stage(args, project, rows):
    def api(method, path, body=None):
        return local_request(args.port, method, path, body)

    def request_id(action):
        seed = f"gewulab:v10:{args.case}:{args.run}:{action}"
        return str(uuid.uuid5(uuid.NAMESPACE_URL, seed))

    history = args.phase == "00"
    same = [p for p in api("GET", "/projects") if p["name"] == project["name"]]
    if len(same) > 1:
        raise RuntimeError("存在多个同名课题。请核对场次。")
    if same:
        current = same[0]
    elif not history:
        raise RuntimeError("找不到本场课题。请先用相同的 case、run、port 准备 00。")
    else:
        created = api("POST", "/projects", dict(project, request_id=request_id("project")))
        # 重试时服务端可能返回初次创建的快照，以现在的状态为准。
        current = api("GET", "/projects/" + created["id"])
    if current["status"] != "active" or not matches(current, project):
        raise RuntimeError("课题设置与演示数据不符。保留现状，请核对场次和课题。")
    pid = current["id"]
    print("课题", current["name"], pid)

    def check_tracking():
        if api("GET", f"/projects/{pid}/tracking")["enabled"] is not False:
            raise RuntimeError("跟进已开启。00 仅在跟进关闭时准备背景，请勿在导入期间开启。")

    existing = api("GET", "/records?project_id=" + pid)
    by_title = {doc["title"]: doc for doc in existing}
    expected = [row["content"]["title"] for row in rows]
    if len(existing) != len(by_title) or set(by_title) != set(expected[:len(existing)]):
        raise RuntimeError("发现额外记录、缺项、改名或后续阶段。现有记录均保留，请核实当前进度。")

    ids = {}
    for row in rows:
        key, content = row["source_key"], row["content"]
        prior = row["phase"] != args.phase
        title = content["title"]
        body = dict(content, project_id=pid, predecessor_ids=[ids[k] for k in row["links"]])
        record = by_title.get(title)
        if prior and (not record or record["status"] != "submitted"):
            raise RuntimeError(f"请先完成 {row['phase']}，在界面核对并正式提交《{title}》。")
        if not record:
            if history:
                check_tracking()
            record = api("POST", "/records", dict(body, request_id=request_id("create:" + key)))
        path = "/records/" + record["id"]
        doc = api("GET", path)
        if doc["project_id"] != pid or doc["title"] != title:
            raise RuntimeError(f"{key} 已移走或改名。保留现有记录，请核对。")
        if not matches(doc, body):
            # 允许沿用本人在界面调整、确认并提交的前序草稿，始终保留调整后的值。
            if not prior or doc["status"] != "submitted":
                raise RuntimeError(f"《{title}》已有改动。保留原样，请在界面核对，不会自动覆盖或提交。")
            revisions = api("GET", path + "/revisions")
            if not any(r["action"] == "created" and matches(r["snapshot"], body) for r in revisions):
                raise RuntimeError(f"《{title}》初版与本包不一致。请核对场次。")
            print("保留本人已提交的修改", key, title)
        ids[key] = doc["id"]
        if prior:
            continue
        if history and doc["status"] == "draft":
            if doc["version"] != 1:
                raise RuntimeError(f"《{title}》有编辑历史，请人工核对。")
            check_tracking()
            api("POST", path + "/submit", {"expected_version": doc["version"],
                                           "request_id": request_id("submit:" + key)})
            doc = api("GET", path)
            if doc["status"] != "submitted" or not matches(doc, body):
                raise RuntimeError(f"请核对《{title}》的最新提交结果。")
        print(key, doc["status"], title, path)


def main():
    # Windows 重定向时常沿用本地编码，预览中的中文、上下标和单位统一按 UTF-8 输出。
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure") and not stream.isatty():
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("phase", choices=("00", "01", "02", "03"))
    parser.add_argument("--case", choices=("J", "W", "T"), default="J")
    parser.add_argument("--run", default="take01", help="同一场次的四步使用同一名称")
    parser.add_argument("--port", type=int, default=8000, help="本机格物 API 端口")
    parser.add_argument("--apply", action="store_true", help="写入独立本机演示库")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,24}", args.run) or not 1 <= args.port <= 65535:
        parser.error("场次为 1–24 位字母、数字、下划线或短横线。端口为 1–65535。")
    project, rows, batch = load_case(args.case, args.phase, args.run)
    if args.apply:
        apply_stage(args, project, rows)
    else:
        action = "提交背景" if args.phase == "00" else "仅建草稿"
        print(f"离线预览 · {project['name']} · {args.phase} · {action} · {len(batch)} 篇", file=sys.stderr)
        print(json.dumps(batch, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, HTTPException, KeyError, ValueError, TypeError, RuntimeError) as exc:
        sys.exit(f"已停止。{exc} 已保存的内容不会回滚。请核对后用相同参数重试。")
