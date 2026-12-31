from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from test_api import client, payload


def project(api):
    row = api.post("/api/v1/projects", json={"request_id": str(uuid4()), "name": "净水材料",
                   "goal": "比较材料的去除率", "criteria": "第二杯去除率至少 90%"}).json()
    return row["id"], f"/api/v1/projects/{row['id']}/insights"


def record(api, project_id, **changes):
    return api.post("/api/v1/records", json=payload(project_id=project_id, **changes)).json()


def correction(score, model=1, record=1, project=1):
    return {"score": score, "expected_model_version": model, "expected_version": record, "expected_project_version": project}


def items(snapshot):
    return {item["record_id"]: item for item in snapshot["items"]}


def test_insights_score_evidence_and_ignore_unfilled_outlines(client):
    api, _ = client
    pid, url = project(api)
    assert api.get(url).json()["items"] == []
    outline = {"type": "doc", "content": [{"type": "heading", "content": [{"type": "text", "text": "实际偏差与下一步"}]},
                                        {"type": "paragraph"}]}
    empty = record(api, pid, title="净水材料", body=outline, conditions="自变量：\n控制变量：\n测量指标与单位：")
    test = record(api, pid, results="第二杯去除率 43%，未达预期", conditions="对照组照光 20 分钟，重复 3 次",
                  thoughts="可能有残留", next_steps="比较清洗前后的去除率")
    api.post(f"/api/v1/records/{test['id']}/submit", json={"request_id": str(uuid4()), "expected_version": 1})
    record(api, None)
    other_id, _ = project(api)
    record(api, other_id)
    result = items(api.get(url).json())
    assert set(result) == {empty["id"], test["id"]}
    assert result[empty["id"]]["status"] == "draft"
    assert not any(result[empty["id"]]["factors"].values())
    assert result[empty["id"]]["excerpts"] == {}
    scored = result[test["id"]]
    assert scored["record_version"] == 2 and scored["status"] == "submitted"
    assert scored["score"] == scored["agent_score"] > 70
    assert scored["manual_score"] is None and scored["original_agent_score"] is None
    assert scored["factors"]["evidence"] == 100 and "43%" in scored["reasons"][1]
    assert scored["excerpts"] == {}
    assert all(test[key] == scored[key] for key in ("title", "experiment_date", "kind", "plain_text", "conditions", "results", "thoughts", "next_steps"))


def test_body_excerpts_are_original_sentences_without_empty_labels(client):
    api, _ = client
    pid, url = project(api)
    text = "控制变量：____\n采用 25℃ 恒温箱；测得 43%，未达预期。测得 46%！可能有残留？下一步重复测量。"
    body = {"type": "doc", "content": [{"type": "heading", "content": [{"type": "text", "text": "可能原因"}]},
                                       {"type": "paragraph", "content": [{"type": "text", "text": text}]}]}
    row = record(api, pid, body=body, conditions="温度：")
    partial = record(api, pid, body=body, results="另见原始读数", thoughts="已排除残留")
    expected = {"conditions": "采用 25℃ 恒温箱；", "results": "测得 43%，未达预期。", "thoughts": "可能有残留？", "next_steps": "下一步重复测量。"}
    result = items(api.get(url).json())
    assert result[row["id"]]["excerpts"] == expected
    assert all(sentence in row["plain_text"] for sentence in expected.values())
    assert result[partial["id"]]["excerpts"] == {key: expected[key] for key in ("conditions", "next_steps")}
    corrected = api.patch(f"{url}/{row['id']}", json=correction(40)).json()
    assert items(corrected)[row["id"]]["excerpts"] == expected


def test_future_work_and_hypotheses_are_not_observations_or_methods(client):
    api, _ = client
    pid, url = project(api)
    text = "我们计划设置对照组。下一步重复记录读数。假设浓度下降。可能出现变化。预期温度稳定在 25℃。"
    body = {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": text}]}]}
    row = record(api, pid, body=body, conditions="计划设置对照组", results="预期去除率达到 95%")
    scored = items(api.get(url).json())[row["id"]]
    assert scored["factors"]["evidence"] == scored["factors"]["reproducibility"] == 0
    assert scored["excerpts"] == {"thoughts": "假设浓度下降。", "next_steps": "我们计划设置对照组。"}


def test_project_weights_relearn_once_per_record_and_transfer(client):
    api, _ = client
    pid, url = project(api)
    other_id, other_url = project(api)
    source, peer = [record(api, pid, results="去除率 43%")["id"] for _ in range(2)]
    record(api, other_id, results="去除率 43%")
    before, other_before = api.get(url).json(), api.get(other_url).json()
    original = items(before)[source]["agent_score"]
    endpoint = f"{url}/{source}"
    learned = api.patch(endpoint, json=correction(95)).json()
    assert learned["model_version"] == 2 and learned["weights"]["evidence"] > before["weights"]["evidence"]
    assert abs(sum(learned["weights"].values()) - 1) < 1e-5
    scored = items(learned)
    assert scored[source]["score"] == scored[source]["manual_score"] == 95
    assert scored[source]["original_agent_score"] == original
    assert scored[source]["agent_score"] == scored[peer]["score"] > original
    assert api.patch(endpoint, json=correction(95, model=2)).json() == learned
    later = record(api, pid, results="去除率 43%")
    assert items(api.get(url).json())[later["id"]]["score"] == scored[peer]["score"]
    revised = api.patch(endpoint, json=correction(0, model=2)).json()
    assert items(revised)[source]["original_agent_score"] == original
    assert items(revised)[source]["score"] == 0
    assert items(revised)[peer]["score"] < original
    restored = api.patch(endpoint, json=correction(95, model=3)).json()
    assert restored["weights"] == learned["weights"] and restored["bias"] == learned["bias"]
    assert api.get(other_url).json() == other_before
    assert len(api.get(f"/api/v1/records/{source}/revisions").json()) == 1


def test_insight_corrections_are_versioned_and_project_scoped(client):
    api, _ = client
    pid, url = project(api)
    other_id, _ = project(api)
    row = record(api, pid)
    rid = row["id"]
    endpoint = f"{url}/{rid}"
    for bad in [-1, 101, True, 1.5, "34"]:
        assert api.patch(endpoint, json=correction(bad)).status_code == 422
    for other in (None, other_id):
        assert api.patch(f"{url}/{record(api, other)['id']}", json=correction(10)).status_code == 404
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda score: api.patch(endpoint, json=correction(score)), [30, 80]))
    assert sorted(response.status_code for response in responses) == [200, 409]
    learned = api.get(url).json()
    assert learned["model_version"] == 2
    api.post(f"/api/v1/records/{rid}/submit", json={"request_id": str(uuid4()), "expected_version": 1})
    submitted = items(api.get(url).json())[rid]
    assert submitted["manual_score"] == items(learned)[rid]["manual_score"]
    assert submitted["original_agent_score"] == items(learned)[rid]["original_agent_score"]
    assert api.patch(endpoint, json=correction(10, model=2)).status_code == 409
    edit = {key: row[key] for key in ("title", "experiment_date", "project_id", "body")}
    api.patch(f"/api/v1/records/{rid}", json={**edit, "results": "实测 40%", "expected_version": 2})
    assert items(api.get(url).json())[rid]["manual_score"] is None
    assert api.patch(endpoint, json=correction(10, model=2, record=2)).status_code == 409
    assert api.patch(endpoint, json=correction(10, model=2, record=3)).status_code == 200
    api.patch(f"/api/v1/projects/{pid}", json={"expected_version": 1, "name": "修订课题"})
    assert items(api.get(url).json())[rid]["manual_score"] is None
    assert api.patch(endpoint, json=correction(20, model=3, record=3)).status_code == 409
