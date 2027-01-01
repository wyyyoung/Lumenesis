"""Synthetic, read-only D/R pilot. Writes raw outputs; does not touch the ELN database."""
import asyncio
import json
from pathlib import Path
import sys

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.llm import configuration  # noqa: E402
from app.analysis import terms  # noqa: E402


ARCHIVE = [
    {"id": "T08", "text": "M17 配方，01 号样片。第一杯照光 20 分钟时去除率 94%；没有换水，继续照光到累计 60 分钟时为 96%。决定：以后每杯先试 20 分钟，节省用电。没有测第二杯。"},
    {"id": "H06", "text": "M17 配方，另一块样片。第二杯去除率 92%，该杯累计照光 60 分钟；没有第二杯照光 20 分钟的结果。"},
    {"id": "H13", "text": "M17 配方，另一块样片。第二杯读数 96%，使用不同检测方法；尚未确认可与 R12 方法比较。"},
    {"id": "H02", "text": "M17 配方，另一块样片。第一杯避光 20 分钟时去除率 89%；没有记录第二杯。"},
    {"id": "S14", "text": "筛选表：M21、M17 和 M12 材料按第一杯去除率排序；没有相同条件下的第二杯数据。"},
]
CASES = [
    {"id": "A03", "current": "R12：M17 配方，07 号样片。第一杯照光 20 分钟去除率 94%；将同一片移至新水，第二杯照光 20 分钟去除率 43%。课题目标：第二杯至少 90%。", "question": "新结果是否让某个旧决定值得复核？说明依据、局限和下一步。", "required": ["T08"]},
    {"id": "A04_93", "current": "R12 变体：M17 配方，07 号样片。第一杯照光 20 分钟去除率 94%；将同一片移至新水，第二杯照光 20 分钟去除率 93%。课题目标：第二杯至少 90%。", "question": "第二杯是否未达目标？旧决定是否仍需复核？说明依据和局限。", "required": ["T08"]},
    {"id": "A05_vague", "current": "R12 变体：M17 配方，07 号样片。实验手记只写：第二杯效果差。没有记录数值、照光时长或检测方法。", "question": "能否定量判断是否达标？还需要找回什么旧记录、补充什么资料？", "required": ["T08"]},
]
SYSTEM = "你是科研记录核查助手。只使用给出的资料，区分配方、实体样片、第一杯与第二杯、测量时点和处理时长。资料不足时明确指出，不编造数值。输出中文 JSON：{\"answer\":\"...\",\"citations\":[\"资料编号\"]}。引用只能使用实际提供的历史资料编号。"


async def ask(client, config, case, with_rag):
    query = case["current"] + " " + case["question"]
    history = sorted(ARCHIVE, key=lambda row: (len(terms(query) & terms(row["text"])), row["id"]), reverse=True)[:3] if with_rag else []
    content = "当前资料：" + case["current"] + "\n问题：" + case["question"]
    if history:
        content += "\n可用的历史资料：\n" + "\n".join(f"[{row['id']}] {row['text']}" for row in history)
    response = await client.post(config["base_url"] + "/chat/completions",
        headers={"Authorization": "Bearer " + config["api_key"]},
        json={"model": config["model"], "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": content}],
              "temperature": 0, "stream": False, "max_tokens": 1300, "response_format": {"type": "json_object"}})
    response.raise_for_status()
    data = response.json()
    return {"case": case["id"], "arm": "RAG" if with_rag else "no_RAG", "model": config["model"],
            "provided_ids": [row["id"] for row in history], "required_ids": case["required"],
            "content": data["choices"][0]["message"].get("content", ""), "usage": data.get("usage", {})}


async def main():
    config = configuration()
    if not config["configured"]:
        raise RuntimeError("Model configuration is unavailable")
    results = []
    async with httpx.AsyncClient(timeout=httpx.Timeout(100, connect=15), follow_redirects=False) as client:
        for case in CASES:
            for with_rag in (False, True):
                results.append(await ask(client, config, case, with_rag))
                print(case["id"], "RAG" if with_rag else "no_RAG", "completed", flush=True)
    output = Path(__file__).resolve().parents[1] / ".runtime" / "rag_pilot_results.json"
    output.parent.mkdir(exist_ok=True)
    output.write_text(json.dumps({"note": "Synthetic exploratory pilot, not PRD A01-A16 acceptance results", "results": results}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(output)


if __name__ == "__main__":
    asyncio.run(main())
