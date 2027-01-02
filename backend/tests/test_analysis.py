import asyncio
from uuid import uuid4

import pytest
from sqlalchemy import select

from test_api import client, payload
from app import worker
from app.analysis import later, validate_findings
from app.models import AnalysisJob


def prepare(api):
    project = api.post('/api/v1/projects', json={"request_id": str(uuid4()), "name": "净水材料", "goal": "筛选可反复使用的材料", "criteria": "第二杯照光20分钟去除率至少90%"}).json()
    old = api.post('/api/v1/records', json=payload(project_id=project['id'], title="M17 上周记录", results="首杯20分钟去除率94%，实际照光60分钟。", thoughts="以后每杯先试20分钟。")).json()
    api.post(f"/api/v1/records/{old['id']}/submit", json={"request_id": str(uuid4()), "expected_version": 1})
    tracking = api.patch(f"/api/v1/projects/{project['id']}/tracking", json={"enabled": True, "focus": "连续使用表现", "expected_version": 0}).json()
    baseline = worker.claim()
    worker.finish(baseline['id'], baseline['token'], raw={"summary": "基线核对完成。", "findings": []})
    current = api.post('/api/v1/records', json=payload(project_id=project['id'], title="M17 本周记录", results="同一片第一杯94%，第二杯43%。", conditions="每杯照光20分钟，原片移到新水中。")).json()
    return project, old, tracking, current


def finding(inputs):
    current, old = inputs['records'][:2]
    return {"summary": "需要核对处理时长的依据。", "findings": [{"kind": "decision_review", "title": "先复核处理时间",
        "reason": "第二杯表现下降，原先缩短时间的决定值得重看。", "limitations": "不能直接认定配方失效。",
        "suggestion": "核对换水前的处理时长，再安排复验。", "evidence": [
            {"source_id": current['source_id'], "field": "results", "quote": current['results']},
            {"source_id": old['source_id'], "field": "thoughts", "quote": old['thoughts']}]}]}


def submit(api, record):
    body = {"request_id": str(uuid4()), "expected_version": record['version']}
    return api.post(f"/api/v1/records/{record['id']}/submit", json=body), body


def test_queue_evidence_and_reminder_actions(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker, 'SessionLocal', factory)
    project, old, tracking, current = prepare(api)
    assert len(api.get('/api/v1/analysis/jobs').json()) == 1
    response, request = submit(api, current)
    assert response.status_code == 200
    api.post(f"/api/v1/records/{current['id']}/submit", json=request)
    claimed = worker.claim()
    assert claimed and claimed['inputs']['records'][0]['id'] == current['id']
    worker.finish(claimed['id'], claimed['token'], raw=finding(claimed['inputs']))
    worker.finish(claimed['id'], claimed['token'], raw=finding(claimed['inputs']))
    notifications = api.get('/api/v1/notifications').json()
    assert len(notifications) == 1
    reminder = notifications[0]
    assert reminder['evidence'][0]['version'] == 2
    assert reminder['evidence'][1]['snapshot']['thoughts'] == '以后每杯先试20分钟。'
    assert len(api.get('/api/v1/notifications', params={'record_id': current['id']}).json()) == 1
    assert len(api.get('/api/v1/notifications', params={'project_id': project['id']}).json()) == 1
    api.patch('/api/v1/notifications/' + reminder['id'], json={'action': 'read'})
    assert api.get('/api/v1/notifications').json()[0]['status'] == 'read'
    api.patch('/api/v1/notifications/' + reminder['id'], json={'action': 'snooze'})
    assert api.get('/api/v1/notifications').json() == []
    api.patch('/api/v1/notifications/' + reminder['id'], json={'action': 'reopen'})
    api.patch('/api/v1/notifications/' + reminder['id'], json={'action': 'dismiss'})
    assert api.get('/api/v1/notifications').json() == []
    assert len(api.get('/api/v1/notifications?include_handled=true').json()) == 1


def test_pause_revision_and_stale_results(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker, 'SessionLocal', factory)
    project, old, tracking, current = prepare(api)
    submit(api, current)
    claimed = worker.claim()
    paused = api.patch(f"/api/v1/projects/{project['id']}/tracking", json={"enabled": False, "focus": tracking['focus'], "expected_version": tracking['version']}).json()
    worker.finish(claimed['id'], claimed['token'], raw=finding(claimed['inputs']))
    assert api.get('/api/v1/notifications').json() == []
    assert worker.claim() is None
    api.patch(f"/api/v1/projects/{project['id']}/tracking", json={"enabled": True, "focus": tracking['focus'], "expected_version": paused['version']})
    claimed = worker.claim()
    worker.finish(claimed['id'], claimed['token'], raw=finding(claimed['inputs']))
    row = api.get('/api/v1/records/' + old['id']).json()
    fields = {key: row[key] for key in ['title', 'experiment_date', 'project_id', 'kind', 'body', 'conditions', 'results', 'thoughts', 'next_steps']}
    api.patch('/api/v1/records/' + old['id'], json={**fields, 'thoughts': '原判断撤回，需要补充复用数据。', 'expected_version': row['version']})
    assert api.get('/api/v1/notifications').json()[0]['validity'] == 'stale'
    fresh = worker.claim()
    current_row = api.get('/api/v1/records/' + old['id']).json()
    api.patch('/api/v1/records/' + old['id'], json={**fields, 'thoughts': '再次更正', 'expected_version': current_row['version']})
    worker.finish(fresh['id'], fresh['token'], raw={'summary': '旧结果', 'findings': []})
    assert next(job for job in api.get('/api/v1/analysis/jobs').json() if job['id'] == fresh['id'])['status'] == 'stale'


def test_quote_validation_retries_and_expired_lease(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker, 'SessionLocal', factory)
    _, _, _, current = prepare(api)
    submit(api, current)
    claimed = worker.claim()
    bad = finding(claimed['inputs'])
    bad['findings'][0]['evidence'][0]['quote'] = '不存在的读数'
    with pytest.raises(ValueError):
        validate_findings(bad, claimed['inputs'])
    bad = finding(claimed['inputs'])
    bad['findings'][0]['reason'] = '下降了51个百分点'
    with pytest.raises(ValueError):
        validate_findings(bad, claimed['inputs'])
    with factory() as db:
        row = db.get(AnalysisJob, claimed['id'])
        row.lease_until = later(-10)
        db.commit()
    recovered = worker.claim()
    assert recovered['id'] == claimed['id'] and recovered['token'] != claimed['token']
    worker.finish(claimed['id'], claimed['token'], raw=finding(claimed['inputs']))
    assert api.get('/api/v1/notifications').json() == []
    worker.finish(recovered['id'], recovered['token'], error='连接失败')
    with factory() as db:
        db.get(AnalysisJob, recovered['id']).available_at = later(-1)
        db.commit()
    last = worker.claim()
    worker.finish(last['id'], last['token'], error='连接失败')
    job = next(row for row in api.get('/api/v1/analysis/jobs').json() if row['id'] == last['id'])
    assert job['status'] == 'failed' and job['attempts'] == 3
    assert api.post('/api/v1/analysis/jobs/' + last['id'] + '/retry').json()['status'] == 'queued'


def test_invalid_model_output_never_publishes(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker, 'SessionLocal', factory)
    _, _, _, current = prepare(api)
    submit(api, current)
    async def invalid(inputs, previous=None, issues=""):
        raw = finding(inputs)
        raw['findings'][0]['evidence'][0]['source_id'] = 'R99'
        return raw
    monkeypatch.setattr(worker, 'analyze', invalid)
    claimed = worker.claim()
    asyncio.run(worker.process_job(claimed))
    assert api.get('/api/v1/notifications').json() == []
    assert next(row for row in api.get('/api/v1/analysis/jobs').json() if row['id'] == claimed['id'])['status'] == 'queued'


def test_invalid_model_output_gets_one_grounded_repair(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker, 'SessionLocal', factory)
    _, _, _, current = prepare(api)
    submit(api, current)
    calls = []

    async def repair(inputs, previous=None, issues=""):
        calls.append((previous, issues))
        raw = finding(inputs)
        if previous is None:
            raw['findings'][0]['evidence'][0]['quote'] = ''
        return raw

    monkeypatch.setattr(worker, 'analyze', repair)
    claimed = worker.claim()
    asyncio.run(worker.process_job(claimed))
    assert len(calls) == 2
    assert calls[1][0]['findings'][0]['evidence'][0]['quote'] == ''
    assert 'findings.0.evidence.0.quote' in calls[1][1]
    assert next(row for row in api.get('/api/v1/analysis/jobs').json() if row['id'] == claimed['id'])['status'] == 'succeeded'
    assert len(api.get('/api/v1/notifications').json()) == 1


def test_title_only_record_gets_missing_evidence_reply(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker, 'SessionLocal', factory)
    project, _, tracking, _ = prepare(api)
    current = api.post('/api/v1/records', json=payload(
        project_id=project['id'], title='今天测试了不同浓度样品',
        body={"type": "doc", "content": [{"type": "paragraph", "content": [
            {"type": "text", "text": "今天测试了不同浓度样品"}]}]})).json()
    submit(api, current)

    async def unexpected(*args, **kwargs):
        raise AssertionError('title-only records must not be sent to the model')

    monkeypatch.setattr(worker, 'analyze', unexpected)
    claimed = worker.claim()
    asyncio.run(worker.process_job(claimed))
    job = next(row for row in api.get('/api/v1/analysis/jobs').json() if row['id'] == claimed['id'])
    assert job['status'] == 'succeeded'
    assert job['result']['findings'][0]['kind'] == 'missing_evidence'
    assert job['result']['findings'][0]['evidence'][0]['quote'] == current['title']
    assert len(api.get('/api/v1/notifications').json()) == 1


def test_multiple_submissions_keep_queue_and_refresh_inflight_scope(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker, 'SessionLocal', factory)
    project, _, _, current = prepare(api)
    submit(api, current)
    claimed = worker.claim()
    second = api.post('/api/v1/records', json=payload(project_id=project['id'], title='后续复验', results='处理时间待核实')).json()
    submit(api, second)
    worker.finish(claimed['id'], claimed['token'], raw=finding(claimed['inputs']))
    assert api.get('/api/v1/notifications').json() == []
    refreshed = worker.claim()
    assert refreshed['id'] == claimed['id']
    assert len(refreshed['inputs']['records']) == 3
    worker.finish(refreshed['id'], refreshed['token'], raw={'summary': '已重新核对最新资料。', 'findings': []})
    following = worker.claim()
    assert following['inputs']['records'][0]['id'] == second['id']
    worker.finish(following['id'], following['token'], raw={'summary': '核对完成。', 'findings': []})
    assert worker.claim() is None
