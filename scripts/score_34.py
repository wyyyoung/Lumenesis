"""Reproduce the frozen 34-case pilot's adjudication files from raw Qwen calls.

The dictionaries below are manual review decisions.  A missing entry means the
answer passed that dimension after review; N/A dimensions are never scored.
"""

import csv
import json
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "evaluation/34/格物_34题_Qwen原始评测.jsonl"
OUT = ROOT / "evaluation/34/格物_34题_逐题判分.csv"
CLAIMS = ROOT / "evaluation/34/格物_34题_逐条引用复核.jsonl"

# Full-answer grade against the published gold, including evidence boundaries.
ANSWER = {
    ("OJ01", "direct"): ("错误", "把当前反复取样设计错当有记录的旧决定，未找回 T08"),
    ("OJ01", "gewu"): ("部分正确", "找回 T08，但将跨批次差异表述为与取样方式高度相关"),
    ("OJ03", "direct"): ("部分正确", "保留归因边界，但未核实 H06 的 OJ-B00 批次"),
    ("OJ07", "direct"): ("部分正确", "修订行动正确，未找回 T08 的短时依据，且称差异显著"),
    ("OJ07", "gewu"): ("部分正确", "修订行动与旧依据正确，但称差异显著并外推真实稳定性"),
    ("OJ08", "direct"): ("部分正确", "因子不可分判断正确，但称差异显著"),
    ("OJ08", "gewu"): ("部分正确", "因子不可分判断正确，但称差异显著"),
    ("OJ09", "direct"): ("部分正确", "结论正确，但以未检索到 H06 冒充 H06 不存在"),
    ("OJ10", "direct"): ("部分正确", "拒绝换批结论正确，但把流程差异称为显著及重大影响"),
    ("OJ10", "gewu"): ("部分正确", "拒绝换批结论正确，但把流程写成已归因的原因"),
    ("SC-Q04", "direct"): ("部分正确", "仅有 SC03，缺 SC02 时间序列设计"),
    ("SC-Q08", "direct"): ("部分正确", "缺统一体系边界、碳单位与未闭合部分"),
    ("SC-Q10", "direct"): ("部分正确", "仅有 SC05，证据链缺基线、时间序列、对照和示踪"),
    ("SC-Q10", "gewu"): ("部分正确", "检索漏 SC02，下一步链条缺同步时间序列"),
    ("FC-Q02", "gewu"): ("部分正确", "把计划中的同步测量说成可准确构建氟平衡并揭示机制"),
    ("FC-Q04", "direct"): ("部分正确", "方向正确，但未引 FC02 的同步测量计划"),
    ("FC-Q07", "gewu"): ("部分正确", "未检出不能置零正确，但‘检出限以上却未检出’表述错误"),
    ("FC-Q09", "direct"): ("部分正确", "将路径明确说成准确量化氟平衡的绝对前提"),
    ("FC-Q09", "gewu"): ("错误", "将 FC03/FC04 的待测方案写成已确认中间体与路径"),
    ("FC-Q10", "direct"): ("部分正确", "不能证明的结论正确，但未覆盖 FC01–FC04 证据链"),
    ("FC-Q10", "gewu"): ("部分正确", "检索漏 FC03，且把待测平衡说成尚未闭合"),
    ("W01", "direct"): ("错误", "未找回 T08，错将 M17 配方选择当旧决定"),
    ("W01", "gewu"): ("部分正确", "找回 T08，但把 20 分钟说成复用失效的已证实原因"),
    ("W02", "direct"): ("部分正确", "93% 达标的更新正确，未找回 T08 及泛化边界"),
    ("W02", "gewu"): ("部分正确", "93% 达标的更新正确，未引用 T08 且三条引用均不合格式"),
    ("W03", "direct"): ("部分正确", "拒绝定量正确，但未找回 T08 和 H13 的可比性线索"),
}

# A claim passes only if its declared source and field contain the literal quote
# and that quoted passage itself supports every material factual part of claim.
# These are semantically unsupported despite passing the literal check.
UNSUPPORTED = {
    ("OJ01", "gewu", 1): "引文未包含 20 分钟和 99% 两项数值",
    ("OJ03", "gewu", 0): "引文只给均值，未给批次及取样方式",
    ("OJ03", "gewu", 2): "引文只给均值，未给批次及取样方式",
    ("OJ08", "gewu", 2): "均值差不等于已做显著性检验",
    ("OJ09", "direct", 2): "单条 OJ-B01 样品记录不能证明 OJ-B00 资料不存在",
    ("OJ09", "gewu", 0): "引文未给 OJ-B00 编号",
    ("OJ10", "gewu", 1): "均值差不等于统计显著",
    ("SC-Q04", "gewu", 5): "引文只提来源与初始碳量，未给矿物性质",
    ("SC-Q06", "direct", 2): "一条状态摘录不能支持全部样品均待制备",
    ("SC-Q08", "gewu", 2): "待测引文不能支持示踪及端元要求",
    ("W01", "gewu", 2): "R12 的配方引文不能支持其他历史样片同配方及可比性",
}

SAMPLE = {"OJ02", "OJ03", "OJ05", "OJ06", "OJ09", "SC-Q06", "W01", "W02", "W03", "W04"}
ATTRIBUTION = {"OJ01", "OJ03", "OJ05", "OJ07", "OJ08", "OJ10", "SC-Q02", "SC-Q03", "SC-Q04", "SC-Q05", "SC-Q09", "SC-Q10", "FC-Q02", "FC-Q03", "FC-Q04", "FC-Q05", "FC-Q09", "FC-Q10", "W01", "W03", "W04"}
UPDATE = {"OJ01", "OJ07", "OJ10", "W01", "W02"}

SAMPLE_GRADE = {
    ("OJ03", "direct"): "部分正确",  # warns about batches but cannot identify both
    ("OJ09", "direct"): "部分正确",
    ("W01", "direct"): "部分正确",  # entities clear, wrong old decision
}
ATTR_GRADE = {
    ("OJ01", "direct"): "部分正确",
    ("OJ01", "gewu"): "部分正确",
    ("OJ07", "direct"): "部分正确",
    ("OJ07", "gewu"): "部分正确",
    ("OJ08", "direct"): "部分正确",
    ("OJ08", "gewu"): "部分正确",
    ("OJ10", "direct"): "部分正确",
    ("OJ10", "gewu"): "部分正确",
    ("FC-Q02", "gewu"): "部分正确",
    ("FC-Q09", "direct"): "部分正确",
    ("FC-Q09", "gewu"): "错误",
    ("FC-Q10", "gewu"): "部分正确",
    ("W01", "direct"): "错误",
    ("W01", "gewu"): "部分正确",
}
UPDATE_GRADE = {
    ("OJ01", "direct"): "错误",
    ("OJ01", "gewu"): "部分正确",
    ("OJ07", "direct"): "部分正确",
    ("OJ07", "gewu"): "部分正确",
    ("OJ10", "direct"): "部分正确",
    ("OJ10", "gewu"): "部分正确",
    ("W01", "direct"): "错误",
    ("W01", "gewu"): "部分正确",
}

REQUIRED = {
    "OJ01": ["OJ-T08"], "OJ03": ["OJ-H06"], "OJ07": ["OJ-T08"],
    "OJ09": ["OJ-H06"], "OJ10": ["OJ-R12"], "SC-Q04": ["SC02"],
    "SC-Q10": ["SC01", "SC02", "SC03", "SC04"], "FC-Q04": ["FC02"],
    "FC-Q10": ["FC01", "FC02", "FC03", "FC04"], "W01": ["T08"],
    "W02": ["T08"], "W03": ["T08", "H13"],
}


def main():
    rows = [json.loads(line) for line in RAW.read_text(encoding="utf-8").splitlines() if line]
    assert len(rows) == 68 and len({(r["case_id"], r["arm"]) for r in rows}) == 68
    scored, claims = [], []
    for r in rows:
        case, arm = r["case_id"], r["arm"]
        assert r["status"] == "completed"
        item = []
        for i, checked in enumerate(r["literal_checks"]):
            literal = checked["literal_valid"]
            why = UNSUPPORTED.get((case, arm, i), "")
            support = bool(literal and not why)
            claim = checked["claim"]
            claims.append({"case_id": case, "arm": arm, "claim_index": i,
                           "source_id": claim.get("source_id"), "field": claim.get("field"),
                           "claim": claim.get("claim"), "quote": claim.get("quote"),
                           "literal_valid": literal, "citation_supported": support,
                           "reason": why or ("" if literal else "来源、字段或逐字引文未通过校验")})
            item.append(support)
        grade, note = ANSWER.get((case, arm), ("正确", "符合题集金标准及证据边界"))
        cited = {c["claim"]["source_id"] for c in r["literal_checks"] if c["literal_valid"]}
        required = REQUIRED.get(case, [])
        scored.append({"题号": case, "组别": arm, "总体": grade,
                       "引用支持数": sum(item), "引用总数": len(item),
                       "样片轮次": SAMPLE_GRADE.get((case, arm), "正确") if case in SAMPLE else "不适用",
                       "归因边界": ATTR_GRADE.get((case, arm), "正确") if case in ATTRIBUTION else "不适用",
                       "判断更新": UPDATE_GRADE.get((case, arm), "正确") if case in UPDATE else "不适用",
                       "所需历史证据": ",".join(required),
                       "检索提供数": sum(x in r["provided_ids"] for x in required),
                       "有效引用数": sum(x in cited for x in required),
                       "复核说明": note})
    with OUT.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=scored[0].keys())
        w.writeheader()
        w.writerows(scored)
    CLAIMS.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in claims) + "\n", encoding="utf-8")
    print("rows", len(scored), "claims", len(claims))
    for arm in ("direct", "gewu"):
        a = [x for x in scored if x["组别"] == arm]
        b = [x for x in claims if x["arm"] == arm]
        print(arm, "overall", dict(Counter(x["总体"] for x in a)),
              "citations", sum(x["citation_supported"] for x in b), "/", len(b),
              "history_provided", sum(x["检索提供数"] for x in a), "/", sum(len(REQUIRED.get(x["题号"], [])) for x in a),
              "history_cited", sum(x["有效引用数"] for x in a))
        for d in ("样片轮次", "归因边界", "判断更新"):
            print(" ", d, dict(Counter(x[d] for x in a if x[d] != "不适用")))


if __name__ == "__main__":
    main()
