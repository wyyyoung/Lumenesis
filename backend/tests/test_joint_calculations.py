from uuid import uuid4

import pytest

from app.calculations import joint_results, meets_threshold, record_calculations
from app.models import Record
from app.services import now
from test_api import client
from test_decisions import edit, post, record


def table(label, columns, *rows):
    return dict(type="table", label=label, columns=columns.split(), value=[list(row) for row in rows])


def ref(row, index=0):
    return {"record_id": row["id"], "version": row["version"], "field_index": index}


def configure(api):
    pid = post(api, "projects", name="验证配对")["id"]
    url = f"/api/v1/projects/{pid}/calculations"
    codes = table("编号卡", "批 新号 来源 条件",
                  "R s4 II 对照".split(), "R h5 I 处理".split(), "R h7 II 处理".split(), "R s6 I 对照".split(),
                  "R x3 I 对照".split(), "R x1 I 处理".split(), "R x2 II 对照".split(), "R x9 II 处理".split())
    columns = "批 编号 时点 测定量 单位 方法"
    bases = table("起点", columns, "R x1 起 10 g M".split(), "R x9 起 20 g M".split(),
                  "R x2 起 8 g M".split(), "R x3 起 5 g M".split())
    treatment = table("终点", columns, "R h5 末 7 g M".split(), "R h7 末 16 g M".split(), "R h5 末 9 g M".split())
    control = table("终点", columns, "R s4 末 7 g M".split(), "R s6 末 2 g M".split())
    rows = [record(api, pid, title=f"记录 {i}", fields=[field])
            for i, field in enumerate((codes, bases, treatment, control))]
    mapping = dict(mode="source", entity="编号", batch="批", condition_entity="新号", condition_batch="批",
                   group="条件", pair="来源", control="对照", operation="retention", unit="g", value="测定量",
                   unit_column="单位", method="方法", method_value="M", time="时点", base_time="起", target_time="末")
    body = dict(mapping=mapping, readings=[ref(row) for row in rows[1:]], conditions=[ref(rows[0])],
                request_id=str(uuid4()))
    return pid, url, rows, body


def by_group(results):
    return {r["group"]: r for r in results}


def test_joint_preview_confirm_auto_append_frozen_trace_and_execution_scope(client):
    api, factory = client
    pid, url, rows, body = configure(api)
    preview = api.post(url + "/joint/preview", json=body)
    assert preview.is_success, preview.text
    results = by_group(preview.json())
    assert results["处理"]["value"] == 80
    assert results["对照"]["value"] == 63.75
    diff = results["处理 − 对照"]
    assert diff["unit"] == "百分点" and diff["value"] == 16.25 and diff["n"] == 2 and diff["status"] == "ok"
    assert [s["value"] for s in diff["samples"]] == [40, -7.5]
    assert diff["samples"][1]["opposite"]
    cells = diff["samples"][0]["cells"]
    assert {(c["role"], c["group"], c["entity"], c["value"]) for c in cells if c["column"] == "测定量"} == {
        ("目标", "处理", "h5", "7"), ("目标", "处理", "h5", "9"), ("基线", "处理", "x1", "10"),
        ("目标", "对照", "s6", "2"), ("基线", "对照", "x3", "5")}
    assert {c["record_id"] for c in cells} == {r["id"] for r in rows}
    assert api.get(url).json()["rules"] == []
    before = now()
    saved = api.post(url + "/joint", json=body).json()
    assert api.post(url + "/joint", json=body).json() == saved
    original = by_group(api.get(url).json()["calculations"])["处理 − 对照"]
    assert len(original["versions"]) == 4
    source = {key: original[key] for key in ("mapping_id", "id", "versions")}
    extra = table("终点", "批 编号 时点 测定量 单位 方法", "R h7 末 0 g M".split())
    extra_row = record(api, pid, fields=[extra])
    newer = by_group(api.get(url).json()["calculations"])
    assert newer["处理 − 对照"]["id"] != original["id"]
    assert newer["处理"]["value"] == 60 and newer["处理 − 对照"]["value"] == -3.75
    assert extra_row["id"] not in newer["对照"]["versions"]
    with factory() as db:
        assert not record_calculations(db, db.get(Record, rows[1]["id"]))
        assert not joint_results(db, pid, as_of=before)
        assert by_group(joint_results(db, pid, versions=original["versions"]))["处理 − 对照"] == original
        assert not joint_results(db, pid, record_ids=[])
        partial = joint_results(db, pid, mapping_id=saved["id"], record_ids=[extra_row["id"]])
        assert partial and all(x["status"] == "incomplete" for x in partial)
        assert all(set(x["versions"]) == {extra_row["id"]} for x in partial)
    changed = edit(api, extra_row, fields=[dict(extra, columns=[*extra["columns"][:-1], "新列"])])
    conflict = by_group(api.get(url).json()["calculations"])["处理"]
    assert "列结构变化" in str(conflict["issues"]) and conflict["status"] == "incomplete"
    assert changed["id"] in conflict["versions"]
    updated = dict(body, mapping_id=saved["id"], expected_mapping_version=1, request_id=str(uuid4()))
    latest = api.post(url + "/joint", json=updated).json()
    assert latest["version"] == 2 and latest["id"] != saved["id"]
    assert api.post(url + "/joint", json=dict(updated, request_id=str(uuid4()))).status_code == 409
    with factory() as db:
        assert not joint_results(db, pid, mapping_id=saved["id"])
    assert api.post(url + "/joint/source", json=source).json() == original
    assert api.post(url + "/joint/source", json=dict(source, id="伪造")).status_code == 404
    other = post(api, "projects", name="另一课题")["id"]
    assert api.post(url.replace(pid, other) + "/joint/source", json=source).status_code == 404
    edit(api, rows[0], project_id=other, fields=rows[0]["fields"])
    assert api.post(url + "/joint/source", json=source).status_code == 404


def test_rejection_only_affects_involved_pairs_and_surviving_data_remain(client):
    api, _ = client
    pid, url, rows, body = configure(api)
    assert api.post(url + "/joint", json=body).is_success
    full = by_group(api.get(url).json()["calculations"])
    base = rows[1]["fields"][0]
    base["value"].pop(0)
    edit(api, rows[1], fields=[base])
    partial = by_group(api.get(url).json()["calculations"])
    pair = partial["处理 − 对照"]
    assert pair["value"] == -7.5 and pair["n"] == 1 and pair["status"] == "incomplete"
    assert "缺少基线" in str(pair["issues"]) and partial["对照"]["status"] == "ok"
    assert any(c["value"] == "9" for e in pair["excluded"] for c in e["cells"])
    assert full["处理"]["n"] == 2 and partial["处理"]["n"] == 1
    codes = rows[0]["fields"][0]
    codes["value"].append(["R", "h5", "III", "处理"])
    edit(api, rows[0], fields=[codes])
    duplicate = by_group(api.get(url).json()["calculations"])
    assert "重复编号" in str(duplicate["处理"]["issues"])
    assert duplicate["对照"]["status"] == "ok" and duplicate["处理 − 对照"]["n"] == 1
    unrelated = record(api, pid, fields=[table("不在范围", "批 编号 时点 测定量 单位 方法", "R h7 末 99 g M".split())])
    assert unrelated["id"] not in duplicate["处理"]["versions"]
    assert by_group(api.get(url).json()["calculations"]) == duplicate


def test_multiple_times_exact_threshold_denominators_zero_and_method(client):
    api, _ = client
    pid = post(api, "projects", name="重复测量")["id"]
    url = f"/api/v1/projects/{pid}/calculations/joint/preview"
    field = table("读数", "轮次 编号 时点 量 单位 方法",
                  *[line.split() for line in ("A i a 3 g m", "A i b 1 g m", "A i c 0 g m",
                                             "B i a 3 g m", "B i b 1 g m", "B i c 未测 g m")])
    initial = record(api, pid, fields=[field])
    spec = dict(mode="entity", entity="编号", batch="轮次", time="时点", value="量", unit="g", unit_column="单位",
                method="方法", method_value="m", operation="ratio", base_time="a", target_time="b",
                additional_times=["c"], direction="lte", threshold=0.3333333333333333)
    body = dict(request_id=str(uuid4()), readings=[ref(initial)], mapping=spec)
    first, other = api.post(url, json=body).json()
    assert first["exact"] == "1/3" and not meets_threshold(first, spec["threshold"], "lte")
    assert first["cohorts"] == {"b": ["A / i", "B / i"], "c": ["A / i"]}
    assert other["value"] == 0 and other["n"] == 1 and "名单不同" in str(first["issues"])
    assert other["status"] == "incomplete" and "未测" in str(other["issues"])
    spec["additional_times"] = []
    assert api.post(url, json=body).json()[0]["passed"] is False
    bad = record(api, pid, fields=[dict(field, value=[line.split() for line in
                                 ("C i a 0 g m", "C i b 1 g m", "D i a 1 kg m", "E i a 1 g n")])])
    body["readings"].append(ref(bad))
    partial = api.post(url, json=body).json()[0]
    assert partial["value"] == pytest.approx(1 / 3)
    assert all(text in str(partial["issues"]) for text in ("基线为零", "单位不同", "方法不同"))


def test_mapping_and_table_conflicts(client):
    api, _ = client
    _, url, _, body = configure(api)
    preview = url + "/joint/preview"
    assert api.post(preview, json=dict(body, conditions=body["readings"])).status_code == 422
    assert api.post(preview, json=dict(body, conditions=[])).status_code == 422
    for overrides in ({"unit": "未知"}, {"condition_batch": ""}, {"pair": ""}, {"method_value": "?"}):
        assert api.post(preview, json=dict(body, mapping={**body["mapping"], **overrides})).status_code == 422
    body["readings"][0]["version"] += 1
    assert api.post(preview, json=body).status_code == 409


def test_added_groups_do_not_rewrite_original_comparison(client):
    api, factory = client
    pid = post(api, "projects", name="可比范围")["id"]
    url = f"/api/v1/projects/{pid}/calculations"

    def add(*entries):
        field = table("按来源", "轮 组 来源 样品 读数 单位 方法", *[line.split() for line in entries])
        return record(api, pid, fields=[field])

    pair = add("I 处理 A s 8 g M", "I 对照 A t 7 g M")
    spec = dict(mode="source", batch="轮", group="组", pair="来源", entity="样品", value="读数",
                unit="g", unit_column="单位", method="方法", method_value="M", control="对照")
    saved = post(api, f"projects/{pid}/calculations/joint", readings=[ref(pair)], mapping=spec)
    original = by_group(api.get(url).json()["calculations"])["处理 − 对照"]
    assert original["status"] == "ok" and original["n"] == 1 and original["value"] == 1
    third = add("I 备选 A u 5 g M", "II 另一轮 A x 3 g M", "I 另一来源 B v 6 g M",
                "I 方法不同 A m 90 g N", "I 单位不同 A j 90 kg M")
    with factory() as db:
        groups = by_group(joint_results(db, pid, mapping_id=saved["id"]))
        assert groups["处理 − 对照"] == original
        alt = groups["备选 − 对照"]
        assert set(alt["versions"]) == {pair["id"], third["id"]}
        assert alt["status"] == "ok" and alt["value"] == -2
        for name in ("另一轮", "另一来源", "方法不同", "单位不同"):
            item = groups[name + " − 对照"]
            assert item["status"] == "incomplete" and item["n"] == 0
        # A later execution can reuse this rule without borrowing the old control.
        fresh = by_group(joint_results(db, pid, record_ids=[third["id"]], mapping_id=saved["id"]))
        assert fresh["备选 − 对照"]["value"] is None
        assert fresh["备选 − 对照"]["versions"] == {third["id"]: third["version"]}
        proposals = joint_results(db, pid, mapping_id=saved["id"], alternative_control="备选")
        assert all(item["control"] == "备选" and item["n"] for item in proposals)
        alternate = by_group(proposals)["处理 − 备选"]
        assert alternate["original_control"] == alternate["mapping"]["control"] == "对照"
        assert alternate["value"] == 3 and alternate["id"] != original["id"]
        for invalid in ("虚构", "对照", "另一轮", "方法不同", "单位不同"):
            assert not joint_results(db, pid, mapping_id=saved["id"], alternative_control=invalid)
    source = {k: alternate[k] for k in ("mapping_id", "versions", "id", "alternative_control")}
    assert api.post(url + "/joint/source", json=source).json() == alternate
    assert api.post(url + "/joint/source", json=dict(source, alternative_control="对照")).status_code == 404
    assert by_group(api.get(url).json()["calculations"])["处理 − 对照"] == original
    add("I 备选 A w 1 g M")
    conflicting = by_group(api.get(url).json()["calculations"])
    assert "重复配对键" in str(conflicting["备选 − 对照"]["issues"])
    assert conflicting["处理 − 对照"] == original


def test_entity_pairing_and_conflicting_conditions(client):
    api, _ = client
    pid = post(api, "projects", name="重复实物和条件核对")["id"]
    preview = f"/api/v1/projects/{pid}/calculations/joint/preview"
    data = table("分组读数", "编号 分组 读数", ["A", "开", "4"], ["A", "关", "2"])
    source = record(api, pid, fields=[data])
    spec = dict(mode="entity", entity="编号", group="分组", pair="编号", control="关", value="读数", unit="g")
    body = dict(request_id=str(uuid4()), readings=[ref(source)], mapping=spec)
    paired = by_group(api.post(preview, json=body).json())
    assert paired["开 − 关"]["value"] == 2 and paired["开 − 关"]["status"] == "ok"

    assignment = table("实物归属", "编号 分组 方法 单位", ["U", "开", "M", "g"], ["V", "关", "N", "g"])
    readings = table("样本", "编号 读数 单位", ["U", "4", "g"], ["V", "2", "kg"])
    row = record(api, pid, fields=[assignment, readings])
    spec = dict(mode="entity", entity="编号", condition_entity="编号", group="分组", value="读数", unit="g")
    body = dict(request_id=str(uuid4()), readings=[ref(row, 1)], conditions=[ref(row)], mapping=spec)
    assert api.post(preview, json=body).status_code == 422
    spec.update(method="方法", method_value="M", unit_column="单位")
    grouped = by_group(api.post(preview, json=body).json())
    assert grouped["开"]["status"] == "ok" and "单位不一致" in str(grouped["关"]["issues"])
    assert any(cell["column"] == "方法" and cell["label"] == "实物归属"
               for cell in grouped["开"]["samples"][0]["cells"])
