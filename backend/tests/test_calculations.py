from uuid import uuid4

import pytest
from sqlalchemy import func, select

from app.calculation_math import Mapping, compute
from app.calculations import CalculationMapping, calculation_version, record_calculations
from app.models import Record
from app.services import now
from test_api import client, payload


def table(columns, rows):
    return {"type": "table", "label": "仪器读数", "columns": columns, "value": rows}


def grouped(field, **roles):
    spec = Mapping(entity="样本", value="读数", unit="mg", **roles)
    spec.validate_columns(field["columns"])
    return {r["group"]: r for r in compute(field, spec)}


def test_wide_pairing_and_recomputed_reported_values():
    columns = ["同源", "样本", "对照样本", "起点", "读数", "对照", "预填"]
    rows = [["01", "A", "a", "40", "36", "31.2", "90"],
            ["02", "B", "b", "41", "36.9", "32.8", "90"],
            ["03", "C", "c", "39", "35.49", "30.42", "91"]]
    roles = dict(pair="同源", comparison="对照", comparison_entity="对照样本",
                 baseline="起点", operation="retention", threshold=85, reported="预填")
    values = grouped(table(columns, rows), **roles)
    assert values["读数"]["passed"] is True and values["对照"]["passed"] is False
    assert values["读数"]["value"] == pytest.approx(271 / 3)
    paired = values["读数 − 对照"]
    assert paired["unit"] == "百分点" and paired["passed"] is None
    assert paired["value"] == pytest.approx(35 / 3)
    assert paired["rows"] == [0, 1, 2] and paired["n"] == 3
    rows[0][4] = "28"
    updated = grouped(table(columns, rows[::-1]), **roles)
    assert updated["读数"]["n"] == 3 and updated["读数"]["passed"] is False
    assert updated["读数"]["conflicts"] == [{"row": 2, "column": "预填", "reported": "90", "computed": 70}]
    assert updated["读数 − 对照"]["samples"][0]["opposite"] is True
    rows[0][0] = ""
    partial = grouped(table(columns, rows), **roles)
    assert partial["读数 − 对照"]["status"] == "incomplete"
    rows[0][0] = "未知"
    partial = grouped(table(columns, rows), **roles)
    assert partial["读数 − 对照"]["n"] == 2
    assert partial["读数 − 对照"]["status"] == "incomplete"


def test_unknown_units_and_changed_headers_need_confirmation():
    spec = Mapping(entity="样本", value="读数（mg）", unit="mg", baseline="基线（g）", operation="ratio")
    with pytest.raises(ValueError, match="单位"):
        spec.validate_columns(["样本", "读数（mg）", "基线（g）"])
    with pytest.raises(ValueError, match="单位"):
        Mapping(entity="样本", value="读数", unit="未知").validate_columns(["样本", "读数"])
    with pytest.raises(ValueError, match="列名"):
        grouped(table(["样本", "读数"], [["A", "1"]]), unit_column="不存在的单位")


def test_long_pairing_technical_repeats_partial_groups_and_threshold_precision():
    columns = ["样本", "配对", "条件", "读数"]
    rows = [["A", "1", "处理", "0"], ["A", "1", "处理", "1"], ["A", "1", "处理", "2"],
            ["B", "1", "参照", "2"], ["C", "2", "处理", "2.99999"], ["D", "2", "参照", "0"]]
    roles = dict(group="条件", pair="配对", control="参照", threshold=2)
    results = grouped(table(columns, rows), **roles)
    assert results["处理"]["n"] == 2 and results["处理"]["passed"] is False
    assert results["参照"]["n"] == 2 and results["参照"]["value"] == 1
    assert results["处理 − 参照"]["samples"][0]["value"] == -1
    rows.append(["E", "1", "处理", "1"])
    duplicate = grouped(table(columns, rows), **roles)
    assert duplicate["处理 − 参照"]["n"] == 1 and duplicate["处理 − 参照"]["status"] == "incomplete"
    assert duplicate["参照"]["status"] == "ok"
    missing = grouped(table(columns, rows[:-2]), **roles)
    assert missing["处理 − 参照"]["status"] == "incomplete"


def test_timepoints_unit_method_quality_and_zero_baseline():
    field = table(["样本", "时间", "读数", "单位", "方法", "质量", "组别"], [
        ["A", "前", "10", "mg", "M", "有效", "X"], ["A", "后", "8", "mg", "M", "有效", "X"],
        ["A", "中", "7", "mg", "M", "有效", "X"], ["B", "前", "0", "mg", "M", "有效", "Y"],
        ["B", "后", "3", "mg", "M", "有效", "Y"], ["C", "前", "1", "g", "M", "有效", "Y"],
        ["C", "后", "1", "mg", "N", "有效", "Y"], ["D", "前", "未检出", "mg", "M", "正常", "Y"],
        ["D", "后", "", "mg", "M", "仪器中断", "Y"], ["E", "后", "未测", "mg", "M", "正常", "Y"],
    ])
    roles = dict(group="组别", time="时间", base_time="前", target_time="后",
                 unit_column="单位", method="方法", method_value="M", quality="质量")
    results = grouped(field, **roles, operation="ratio")
    assert results["X"]["value"] == 0.8 and results["X"]["rows"] == [0, 1]
    assert results["X"]["passed"] is None and results["X"]["status"] == "ok"
    assert results["X"]["excluded"][0]["category"] == "仅供线索"
    assert results["Y"]["status"] == "incomplete" and results["Y"]["value"] is None
    for label in ("基线为零", "方法", "单位", "未测", "未检出", "仪器中断"):
        assert label in str(results["Y"]["issues"])
    delta = grouped(field, **roles, operation="difference", direction="lte", threshold=-1)
    assert delta["X"]["value"] == -2 and delta["X"]["passed"] is True


def test_confirmed_mapping_history_replay_and_revision(client):
    api, factory = client
    pid = api.post("/api/v1/projects", json={"request_id": str(uuid4()), "name": "采样"}).json()["id"]
    url = f"/api/v1/projects/{pid}/calculations"
    field = table(["样本", "读数"], [["A", "30"], ["B", "28"]])
    body = payload(project_id=pid, fields=[field])
    rid = api.post("/api/v1/records", json=body).json()["id"]
    path = f"/api/v1/records/{rid}"
    req = dict(request_id=str(uuid4()), record_id=rid, field_index=0, expected_version=2,
               expected_mapping_version=0, mapping=dict(entity="样本", value="读数", unit="mg", threshold=30))
    assert api.post(url, json=req).status_code == 404
    assert api.post(path + "/submit", json={"request_id": str(uuid4()), "expected_version": 1}).status_code == 200
    with factory() as db:
        before = calculation_version(db, pid)
    assert api.post(url + "/preview", json=req).json()[0]["value"] == 29
    assert api.get(url).json()["calculations"] == []
    frozen = now()
    confirmed = api.post(url, json=req)
    assert confirmed.status_code == 200, confirmed.text
    saved = confirmed.json()
    assert api.post(url, json=req).json() == saved
    assert api.post(url, json=dict(req, request_id=str(uuid4()))).status_code == 409
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(CalculationMapping)) == 1
        assert before != calculation_version(db, pid)
        assert record_calculations(db, db.get(Record, rid), as_of=frozen) == []
        initial = record_calculations(db, db.get(Record, rid), saved["id"])[0]
    assert initial["passed"] is False
    del body["request_id"]
    field["value"][1][1] = "31"
    assert api.patch(path, json={**body, "expected_version": 2}).status_code == 200
    current = api.get(url).json()["calculations"][0]
    assert current["id"] != initial["id"] and current["version"] == 3
    assert current["passed"] is True and current["n"] == 2
    review_time = now()
    revised = dict(req, request_id=str(uuid4()), expected_mapping_version=1, expected_version=3,
                   mapping={**req["mapping"], "threshold": 32})
    saved_again = api.post(url, json=revised).json()
    with factory() as db:
        row = db.get(Record, rid)
        assert record_calculations(db, row, as_of=review_time) == [current]
        assert record_calculations(db, row, saved["id"]) == []
        assert record_calculations(db, row, saved_again["id"])[0]["passed"] is False
    assert api.get(f"{url}/{saved_again['id']}/records/{rid}/versions/2").status_code == 404
    original = api.get(f"{url}/{saved['id']}/records/{rid}/versions/2").json()
    assert original["calculations"] == [initial] and original["field"]["value"][1][1] == "28"
    field["columns"][1] = "新读数"
    assert api.patch(path, json={**body, "expected_version": 3}).status_code == 200
    assert api.get(url).json()["calculations"][0]["status"] == "incomplete"
    with factory() as db:
        assert record_calculations(db, db.get(Record, rid), "missing") == []
