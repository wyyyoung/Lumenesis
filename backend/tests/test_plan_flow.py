from uuid import uuid4

import pytest

from app import llm
from app.decisions import decision_context
from app.models import Record
from test_api import client
from test_decisions import edit, post, record
from test_questions import discovery, save


def test_question_plan_preview_freezes_versions_and_only_selected_material(client, discovery, monkeypatch):
    api, _ = client
    pid, notice, _ = discovery
    path = f"projects/{pid}/"
    url = "/api/v1/" + path
    question = "M17 的去除率是否受水温影响？"
    saved = save(api, pid, notice, question=question)
    original = record(api, pid, next_steps="计划测量 M17 的去除率。", results="未选择的读数")
    link = dict(question_id=saved["id"], question_version=1,
                original_id=original["id"], original_version=original["version"])
    sent = []

    async def proposal(messages):
        sent.append(messages[1]["content"])
        yield ('{"changes":"增加对照","groups":[{"name":"对照","n":1}],"fixed":"同批",'
               '"explanation":"需排除水温差异","retain":"继续","revise":"调整","defer":"补测","metric":"去除率"}')

    monkeypatch.setattr(llm, "generate_reply", proposal)
    cards = api.get(url + "design-context", params=link).json()
    plan = next(c for c in cards if c.get("original"))
    assert plan["text"] == original["next_steps"]
    assert any(c["label"].startswith("问题依据") for c in cards)
    assert not sent
    body = dict(link, question=question, keys=[plan["key"]])
    assert api.post(url + "design", json=dict(body, question="替换问题")).status_code == 409
    assert not sent
    generated = api.post(url + "design", json=body).json()
    assert original["next_steps"] in sent[0] and "未选择的读数" not in sent[0] and "94%" not in sent[0]
    assert generated["groups"][0]["n"] is None
    fields = {k: generated[k] for k in ("fixed", "metric", "retain", "revise", "defer", "groups")}
    draft = post(api, path + "plans", **body, **fields, proposal=generated)
    check = dict(body, **fields, id=draft["id"], expected_version=1, confirmed=True)
    assert api.post(url + "plans", json=dict(check, request_id=str(uuid4()))).status_code == 422
    check.update(groups=[{"name": "对照", "n": 2}], available=2)
    post(api, path + "plans", **check)
    state = api.get(url + "decisions").json()
    versions = [i["content"] for i in state["history"] if i["kind"] == "plan"]
    assert versions[0]["total"] is None and versions[1]["total"] == 2 and not state["reviews"]
    assert versions[1]["original"]["text"] == original["next_steps"]
    assert api.get("/api/v1/records/" + original["id"]).json()["version"] == original["version"]
    linked, = api.get(url + "questions").json()
    assert linked["plans"][-1]["question_version"] == 1 and linked["plans"][-1]["version"] == 2
    edit(api, original, next_steps="计划已修订")
    assert api.get(url + "design-context", params=link).status_code == 409
    assert api.post(url + "design", json=body).status_code == 409 and len(sent) == 1
    assert api.post(url + "plans", json=dict(body, request_id=str(uuid4()))).status_code == 409


def reading(*lines):
    return [dict(type="table", label="实测", columns=["编号", "组别", "读数", "单位"],
                 value=[line.split() for line in lines])]


@pytest.mark.parametrize("joint", [True, False])
def test_execution_scope_exact_threshold_revisions_and_stale_evidence(client, joint):
    api, factory = client
    pid = post(api, "projects", name="执行范围")["id"]
    path = f"projects/{pid}/"
    url = "/api/v1/" + path
    prior = record(api, pid, fields=reading("A 处理 0 g", "B 对照 2 g"))
    spec = dict(entity="编号", value="读数", unit="g", group="组别", unit_column="单位")
    if joint:
        ref = dict(record_id=prior["id"], version=prior["version"], field_index=0)
        rule = post(api, path + "calculations/joint", readings=[ref], mapping=dict(spec, mode="entity"))
    else:
        rule = post(api, path + "calculations", record_id=prior["id"], field_index=0, mapping=spec,
                    expected_version=prior["version"], expected_mapping_version=0)
    fields = dict(question="处理组质量达标吗", confirmed=True, mapping_id=rule["id"], threshold=5, metric="质量",
                  fixed="同批", groups=[dict(name="处理", n=1), dict(name="对照", n=1)], available=2,
                  retain="保留", revise="调整", defer="暂缓", target="处理", unit="g")
    plan = post(api, path + "plans", **fields)
    record(api, pid, fields=reading("A 处理 0 g", "B 对照 1 g"))  # Out of scope, despite matching columns.

    def link(rows, **updates):
        primary = rows[0]
        args = dict(plan_id=plan["id"], plan_version=1, record_id=primary["id"],
                    record_version=primary["version"], action="link")
        if joint:
            args["execution_versions"] = {r["id"]: r["version"] for r in rows}
        args.update(updates)
        item = post(api, path + "decisions", **args)
        action = api.get(url + "decisions").json()["history"][-1]["content"]
        assert not action["active"]
        return action["review"], dict(args, id=item["id"], expected_version=1, action="adopt")

    for value, control, deviation, expected in [
        ("6", "g", "", "retain"), ("4.9999999999999999999", "g", "", "revise"),
        ("9", "", "", "defer"), ("8", "kg", "", "defer"), ("7", "g", "换设备", "defer"),
    ]:
        lines = [f"A 处理 {value} g"] * 2
        if control:
            lines.append("B 对照 2 " + control)
        rows = [record(api, pid, fields=reading(*part)) for part in
                ([lines[:2], lines[2:]] if control and joint else [lines])]
        result, adopt = link(rows, deviation=deviation)
        assert result["branch"] == expected
        if expected == "retain":
            first, accepted = rows, adopt
            target = next(m for m in result["observations"] if m["group"] == "处理")
            assert target["n"] == 1 and target["value"] == 6
            with factory() as db:
                ctx = decision_context(db, db.get(Record, rows[0]["id"]))
                assert ctx["reviews"][0]["branch"] == "retain"
            post(api, path + "decisions", **adopt)
        elif expected == "defer":
            assert api.post(url + "decisions", json=dict(adopt, request_id=str(uuid4()))).status_code == 409

    experience = dict(task="称量", trigger="样品", check="核实仪器", source_id=first[0]["id"],
                      source_version=first[0]["version"], decision_id=accepted["id"], decision_version=2,
                      state="enabled")
    rule = post(api, path + "experiences", **experience)
    future = record(api, pid, title="称量样品")
    with factory() as db:
        assert decision_context(db, db.get(Record, future["id"]))["experiences"][0]["id"] == rule["id"]
    edit(api, first[-1], thoughts="核对仪器")
    with factory() as db:
        assert not decision_context(db, db.get(Record, future["id"]))["experiences"]
    assert api.post(url + "experiences", json=dict(experience, request_id=str(uuid4()))).status_code == 409
    stale = next(r for r in api.get(url + "decisions").json()["reviews"] if r["record_id"] == first[0]["id"])
    assert stale["stale"]
    assert api.post(url + "decisions", json=dict(accepted, expected_version=2, request_id=str(uuid4()))).status_code == 409
    second = post(api, path + "plans", **dict(fields, threshold=4, id=plan["id"], expected_version=1))
    assert second["version"] == 2
    posthoc, _ = link([prior], plan_version=2)
    assert posthoc["branch"] == "defer" and not posthoc["observations"] and "事后补充" in posthoc["gaps"][0]
    saved = api.get(url + "decisions").json()["history"]
    assert [v["content"]["threshold"] for v in saved if v["kind"] == "plan"] == [5, 4]


def test_other_project_control_restriction_survives_deselection_and_revision(client, monkeypatch):
    api, factory = client
    project = post(api, "projects", name="当前课题")["id"]
    other = post(api, "projects", name="外部课题")["id"]
    record(api, other, title="受限参照")
    path = f"projects/{project}/"
    url = "/api/v1/" + path
    post(api, path + "controls", control_id=other)
    cards = api.get(url + "design-context", params={"control_id": other}).json()
    keys = [c["key"] for c in cards if c.get("control_id")]

    async def proposal(messages):
        assert "受限参照" in messages[1]["content"]
        yield ('{"groups":[],"fixed":"依照受限参照","explanation":"解释","retain":"继续",'
               '"revise":"调整","defer":"补测","metric":"读数"}')

    monkeypatch.setattr(llm, "generate_reply", proposal)
    generated = api.post(url + "design", json=dict(control_id=other, keys=keys, question="可比吗")).json()
    assert generated["local_only"]
    fields = dict(question="可比吗", fixed=generated["fixed"], metric="读数", retain="继续", revise="调整", defer="补测")
    draft = post(api, path + "plans", **fields, proposal=generated)
    confirmed = post(api, path + "plans", **fields, confirmed=True, id=draft["id"], expected_version=1,
                     local_only=False)
    row = record(api, project, title="手动核查", thoughts=confirmed["id"])
    args = dict(record_id=row["id"], record_version=row["version"], plan_id=confirmed["id"], plan_version=2)
    link = post(api, path + "decisions", **args, action="link")
    post(api, path + "decisions", **args, action="keep", id=link["id"], expected_version=1)
    with factory() as db:
        context = decision_context(db, db.get(Record, row["id"]))
        assert not context["plans"] and not context["reviews"]
    state = api.get(url + "decisions").json()
    assert state["reviews"][0]["decision_version"] is None
    assert all(i["content"]["local_only"] for i in state["history"] if i["kind"] == "plan")
    response = api.post(url + "experiences", json=dict(
        request_id=str(uuid4()), task="核查", trigger="读数", check="核实仪器", state="enabled",
        decision_id=link["id"], decision_version=2, source_id=row["id"], source_version=row["version"]))
    assert response.status_code == 409 and "其他课题" in response.text


def test_design_does_not_promote_unsupported_significance(client, monkeypatch):
    api, _ = client
    pid = post(api, "projects", name="均值检查")["id"]
    async def overclaim(messages):
        yield ('{"changes":"增加对照","groups":[],"fixed":"同温","explanation":"实验组显著重于对照",'
               '"retain":"继续","revise":"调整","defer":"补测","metric":"质量"}')
    monkeypatch.setattr(llm, "generate_reply", overclaim)
    result = api.post(f"/api/v1/projects/{pid}/design", json={"question":"如何比较质量？","keys":[]})
    assert result.status_code == 422 and "描述性差异" in result.text
    assert not api.get(f"/api/v1/projects/{pid}/decisions").json()["history"]


def test_design_validates_fenced_response_and_keeps_invalid_output_unsaved(client, monkeypatch):
    api, _ = client
    pid = post(api, "projects", name="设计校验")["id"]
    url = f"/api/v1/projects/{pid}/"
    body = {"question":"如何按来源配对？","keys":[]}
    async def generate(messages):
        yield answer
    monkeypatch.setattr(llm, "generate_reply", generate)
    answer = ('```JSON\n{"groups":[],"fixed":"同温","explanation":"核对来源",'
              '"retain":"继续","revise":"调整","defer":"补测","metric":"质量"}\n```')
    assert api.post(url+"design", json=body).is_success
    for answer, reason in (('{"groups":', "JSON"), ('{"groups":[]}', "字段")):
        error = api.post(url+"design", json=body)
        assert error.status_code == 502 and reason in error.text
    assert not api.get(url+"decisions").json()["history"]
