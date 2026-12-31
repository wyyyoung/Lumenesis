"""Independent, deterministic D case. No existing workspace is opened by --export or --check."""
import argparse
import csv
import io
import json
import os
import random
import sqlite3
import sys
from contextlib import closing
from itertools import product
from math import exp, isclose
from pathlib import Path
from statistics import mean, stdev
from tempfile import TemporaryDirectory
from uuid import NAMESPACE_URL, uuid4, uuid5


HERE = Path(__file__).resolve().parent
BACKEND = HERE.parent / "backend"
PUBLIC = HERE / "public"
CSV = PUBLIC / "data" / "D-droplets.csv"
NAME = "D · 乙醇水液滴的两阶段蒸发（合成演示）"
SEED = 20261231
LEVELS = range(0, 61, 10)
TIMES = range(0, 121, 20)
QUESTION = "提高乙醇质量分数时，液滴前 60 s 的损失比例会逐级增加吗？后 60 s 是否明显放慢？"
RULE = "三滴均值的相邻前段增量均 ≥0.50 个百分点，且 20% 至 60% 各组的平均前后段差均 ≥4.00 个百分点。"
QC = "V₀ 在 4.950–5.050 μL，体积逐点递减。七帧均需 24.7–25.3 °C、43–47% RH。任一越界则整滴隔离并另测。"
FORMULA = "前段 A = 100(V₀−V₆₀)/V₀，后段 B = 100(V₆₀−V₁₂₀)/V₀，均为初始体积的百分比。逐滴计算 Δ = A−B，单位为百分点。"


def losses(volumes):
    v0, v60, v120 = volumes
    a, b = 100 * (v0 - v60) / v0, 100 * (v60 - v120) / v0
    return a, b, a - b


def sample():
    """One row per frame. D10-3 keeps its full trajectory even after the independent D14 repeat."""
    rng = random.Random(SEED)
    drops = []
    for w, rep in [(w, n) for w in LEVELS for n in (1, 2, 3)] + [(40, 4)]:
        code = f"D{6 + w // 10:02}" if rep < 4 else "D14"
        v0 = round(5 + rng.gauss(0, .012), 3)
        a = 4.3 + 16.5 * (1 - exp(-w / 30)) + rng.gauss(0, .22)
        b = 4.0 + 5.4 * (1 - exp(-w / 35)) + rng.gauss(0, .18)
        frames = []
        for t in TIMES:
            temperature = round(rng.uniform(24.8, 25.2), 1)
            humidity = round(rng.uniform(44, 46), 1)
            u = (t % 60) / 60
            loss = a * min(t, 60) / 60 + b * max(t-60, 0) / 60 + .024 * w * u * (1-u)
            if (w, rep) == (40, 3) and t >= 40:
                humidity -= 7
                loss += 6 * min(1, (t-20) / 40) + 1.2 * max(t-60, 0) / 60
            frames.append([f"{code}-{rep}", str(t), f"{v0 * (1 - loss / 100):.3f}",
                           f"{temperature:.1f}", f"{humidity:.1f}"])
        v = [float(row[2]) for row in frames]
        assert 4.95 <= v[0] <= 5.05 and all(x > y > 0 for x, y in zip(v, v[1:]))
        valid = all(24.7 <= float(row[3]) <= 25.3 and 43 <= float(row[4]) <= 47 for row in frames)
        drops.append(dict(code=code, id=frames[0][0], w=w, frames=frames, valid=valid, endpoints=v[::3],
                          metrics=losses(v[::3])))
    return drops


FRAME = ["液滴编号", "时间 (s)", "体积 (μL)", "温度 (°C)", "相对湿度 (%)"]
METRICS = ["A (%)", "B (%)", "Δ (百分点)"]


def csv_data(drops):
    out = io.StringIO(newline="")
    writer = csv.writer(out)
    writer.writerow(["数据性质", "记录", "实验日期", "乙醇质量分数 (%)", *FRAME, "本帧事件",
                     "整滴纳入主分析", "复测对应原滴", *METRICS, "随机种子"])
    for d in drops:
        for frame in d["frames"]:
            metrics = [f"{x:.6f}" for x in d["metrics"]] if frame[1] == "120" else [""] * 3
            writer.writerow(["合成演示", d["code"], "2026-12-" + d["code"][1:], d["w"], *frame,
                             "模拟湿度越界" if float(frame[4]) < 43 else "", "是" if d["valid"] else "否",
                             "D10-3" if d["code"] == "D14" else "", *metrics, SEED])
    return out.getvalue().encode("utf-8-sig")


def summarize(group):
    return [mean(xs) for xs in zip(*(d["metrics"] for d in group))]


def bounds(group):
    # All eight endpoints of the three-dimensional rounding interval.
    estimates = []
    for d in group:
        estimates.append(list(zip(*(losses([v + shift for v, shift in zip(d["endpoints"], offsets)])
                                     for offsets in product([-.0005, .0005], repeat=3)))))
    return [(mean(map(min, col)), mean(map(max, col))) for col in zip(*estimates)]


def validate(drops):
    rows = list(csv.reader(io.StringIO(csv_data(drops).decode("utf-8-sig"))))[1:]
    assert len(rows) == 154 and len({r[4] for r in rows}) == 22
    assert {r[4] for r in rows if r[10] == "否"} == {"D10-3"}
    for w in LEVELS:
        assert sum(d["valid"] and d["w"] == w for d in drops) == 3
    for i in range(0, len(rows), 7):
        run = rows[i:i+7]
        assert [int(r[5]) for r in run] == list(TIMES)
        assert len({r[4] for r in run}) == 1
        v0, v60, v120 = [float(r[6]) for r in run[::3]]
        a, b, delta = map(float, run[-1][12:15])
        assert isclose(a, 100 * (1 - v60/v0), abs_tol=1e-6)
        assert isclose(a + b, 100 * (1 - v120/v0), abs_tol=1e-6)
        assert isclose(delta, 100 * (1 + (v120 - 2*v60)/v0), abs_tol=1e-6)


def doc(*lines):
    blocks = []
    for line in lines:
        if line.startswith("#"):
            blocks.append(dict(type="heading", attrs={"level": 2}, content=[dict(type="text", text=line[1:])]))
        else:
            blocks.append(dict(type="paragraph", content=[dict(type="text", text=line)]))
    return dict(type="doc", content=blocks)


def table(label, columns, rows):
    return dict(type="table", label=label, columns=columns, value=[list(map(str, row)) for row in rows])


def number(label, unit, value=""):
    return dict(type="number", label=label, unit=unit, value=str(value))


def series_fields(group):
    return [
        dict(type="section", label="乙醇水液滴与采集条件"),
        number("乙醇质量分数", "%", group[0]["w"] if group else ""),
        number("独立液滴数", "滴", len(group) if group else ""),
        dict(type="single", label="采集类型", options=["首轮", "复测"],
             value=("复测" if group[0]["code"] == "D14" else "首轮") if group else ""),
        table("逐帧原始读数", FRAME, [frame for d in group for frame in d["frames"]]),
        table("逐滴计算", ["液滴编号", *METRICS, "环境质控"],
              [[d["id"], *[f"{x:.3f}" for x in d["metrics"]], "通过" if d["valid"] else "隔离"] for d in group]),
        dict(type="checkbox", label="全部液滴通过质控", value=bool(group) and all(d["valid"] for d in group)),
    ]


def templates():
    return [
        dict(name="D · 乙醇水液滴分段读数", kind="experiment",
             body=doc("#测量目的", "待检验的变化方向：", "#取样与成像", "样品批次、基底位置和起始帧："),
             conditions="温度与湿度范围：\n时间间隔：", results="前段与后段损失比例：\n异常帧：",
             thoughts="两段差异及其他可能解释：", next_steps="需要补测的条件：", fields=series_fields([])),
        dict(name="D · 蒸发异常与复测核验", kind="observation",
             body=doc("#事件回溯", "首个超限帧和预设判据：", "#复测安排", "复测条件与独立性："),
             conditions="仪器状态与环境记录：", results="原始结果与复测结果：", thoughts="排序是否改变：",
             next_steps="后续核实：", fields=[
                 dict(type="text", label="原滴编号", value=""),
                 dict(type="date", label="复测日期", value=""),
                 dict(type="multiple", label="受影响项目", options=["体积", "温度", "湿度", "时钟"], value=[]),
                 table("重新计算", ["处理口径", "有效滴数", *METRICS], []),
                 dict(type="checkbox", label="原始轨迹已保留", value=False),
             ]),
    ]


def notebook(drops):
    records = {}

    def add(i, label, parents, question, method, conditions, results, thoughts, plan, *fields, kind="discussion"):
        code = f"D{i:02}"
        date = f"2026-12-{i:02}"
        assert len(records) == i-1 and all(p in records and p < i for p in parents)
        records[i] = (parents, dict(
            title=f"{code} · {label}（合成）", experiment_date=date, kind=kind,
            body=doc(f"合成演示 · {code} · 乙醇水液滴蒸发。日期与数值均为模拟，P01、P02 只作背景。",
                     "#问题", question, "#方法与依据", method),
            conditions=conditions, results=results, thoughts=thoughts, next_steps=plan,
            fields=[dict(type="date", label="模拟实验日", value=date), *fields]))

    add(1, "研究问题", [], QUESTION,
        "把总损失拆成时长相同的两段。P01 提醒我们区分基底温度与初始组成，P02 提供铺展与回缩的背景。这里不引用论文的实验读数。",
        "同一批玻璃基底，空气和基底的设定温度均为 25 °C。仅改变初始乙醇质量分数 w。",
        "确定 0–60 s 和 60–120 s 两个观察窗口。每一滴同时提供前段与后段，纯水组提供基线。",
        "只看 120 s 的累计损失无法区分变化发生在哪一段。分段比较仍不能直接推断液滴组成。",
        "在生成体积读数前锁定两个问题的判据。",
        table("研究变量", ["角色", "变量", "单位"], [["自变量", "初始乙醇质量分数", "%"], ["因变量", "分段损失", "%"], ["配对差", "前段减后段", "百分点"]]))
    add(2, "锁定判据", [1], "什么变化才计为本例中值得追踪的差别？", FORMULA,
        "两段共用本滴 V₀。Δ 先在滴内相减再跨滴平均。用未舍入的比值判定。", RULE,
        "阈值仅是教学决策线。纯水和 10% 组也报告 Δ，但不参加第二条判定。",
        "预先规定液滴独立性、超限隔离与补测办法。", number("相邻前段增量下限", "百分点", .50),
        number("平均分段差下限", "百分点", 4), number("分段判定起始质量分数", "%", 20))
    add(3, "采集与质控方案", [2], "如何把连续帧与独立重复分开？",
        "每组用同一批溶液在三个新位置分别滴样。以落滴后首个完整轮廓为 0 s，每 20 s 取一帧，体积读到 0.001 μL。",
        QC, "7 个浓度 × 3 滴 × 7 帧，首轮计划 147 帧。每组以三滴合格数据为准，越界的七帧整组保留供复核。",
        "一滴的 7 帧相互依赖。把这些帧当作 7 个独立样本会高估重复次数。",
        "分别检查体积读数和环境计时链，两个检查都通过再测基线。",
        table("预定采样", ["浓度 (%)", "独立滴数", "取样时刻 (s)"], [[w, 3, "0 / 20 / 40 / 60 / 80 / 100 / 120"] for w in LEVELS]))
    calibration = [4.992, 5.003, 5.005]
    volume_error = max(abs(v - 5) for v in calibration)
    assert volume_error < .020
    add(4, "体积标尺校准", [3], "体积通道在名义 5 μL 附近能否通过核验？",
        "对同一已知体积的合成标准轮廓重新定位三次，检查读数与标称量的绝对偏差。",
        "标准轮廓折算体积 5.000 μL。单次允许偏差 ≤0.020 μL。",
        f"平均读数 {mean(calibration):.3f} μL，最大绝对偏差 {volume_error:.3f} μL，3 次均通过。",
        "这是单点核验，不能排除较小液滴的边缘分割误差。", "与独立时钟和湿度核验结果合并后决定是否采集。",
        table("标准轮廓读数", ["序号", "读数 (μL)", "偏差 (μL)"], [[n, f"{v:.3f}", f"{v-5:.3f}"] for n, v in enumerate(calibration, 1)]),
        kind="experiment")
    add(5, "计时与湿度核验", [3], "两个 60 s 窗口的时间基准是否可靠？",
        "计时器与模拟参考时钟同步，记录 60 s 与 120 s 的显示值，并在 45.0% RH 参考点比对湿度通道。",
        "允许时钟绝对偏差 ≤0.20 s，湿度绝对偏差 ≤0.5 个百分点。",
        "显示 60.02 s 和 120.04 s，最大偏差 0.04 s。湿度显示 44.8% RH，低 0.2 个百分点，均通过。",
        "校准通过只覆盖参考时刻。后续仍需逐帧检查环境。",
        "合并 D04 的结果，启动纯水对照。", table("参考值比对", ["通道", "参考值", "读数", "单位"],
                                            [["计时", 60, "60.02", "s"], ["计时", 120, "120.04", "s"], ["湿度", "45.0", "44.8", "% RH"]]),
        kind="experiment")

    notes = [
        ("纯水基线", "纯水两段损失是否接近？", "D06-1 的后段损失略大于前段，说明单滴差值可跨过零。", "以纯水前段均值为参照，加入 10% 组。"),
        ("10% 起始响应", "低含量乙醇是否改变早期损失？", "相对纯水前段增加较多，仍需区分组间变化和同滴减速。", "按预案进入首个参与分段判定的 20% 组。"),
        ("20% 阈值起点", "第一个纳入分段判定的浓度是否达标？", "三滴均呈前快后慢。还需检查这一幅度能否保持。", "保持时间窗不变，测量 30% 组。"),
        ("30% 中段对照", "增量是否仍和低浓度组一样大？", "早期增量开始收窄，后段损失本身也在上升。", "在 40% 组继续记录湿度，避免将环境变化归给组成。"),
        ("40% 湿度超限", "第三滴的轨迹为什么偏离另两滴？", "D10-3 从 40 s 起湿度越界。三滴的原始均值只供追查，不能直接进入主分析。", "隔离 D10-3 并交 D13 回溯。复位环境后继续 50% 组。"),
        ("50% 环境复位", "环境复位后，是否还出现湿度越界？", "七个时点均在限内。40% 的原始均值看似更高，须等独立复测后再比较。", "完成 60% 组，保留 40% 组的缺口。"),
        ("60% 最高浓度", "最末一档的增量能否越过 0.50 个百分点？", "最高浓度的组内波动值得报告。相邻均值差不能替代显著性检验。", "与 40% 复测分支汇合，统一计算样本标准差。"),
    ]
    for n, (label, question, thought, plan) in enumerate(notes, 6):
        group = [d for d in drops if d["code"] == f"D{n:02}"]
        w = group[0]["w"]
        a, b, delta = summarize(group)
        result = f"首轮三滴均值 A = {a:.3f}%，B = {b:.3f}%，Δ = {delta:.3f} 个百分点。"
        if w == 40:
            result += "其中 1 滴未通过环境质控，请查 D13 和 D14。"
        add(n, label, [4, 5] if n == 6 else [n-1], question,
            f"从 D-droplets.csv 筛选 D{n:02}，用每滴的 0、60、120 s 三帧换算。表内同时保留中间帧以核对轨迹。" + FORMULA,
            f"w = {w}%，名义滴量 5.000 μL。每滴单独计时，3 滴共 21 帧。" + QC,
            result, thought, plan, *series_fields(group), kind="experiment")

    four = [d for d in drops if d["w"] == 40]
    problem, repeat = four[2:]
    bad_rows = [row for row in problem["frames"] if float(row[4]) < 43]
    add(13, "超限原因核查", [10], "需要排除单个异常帧，还是整条轨迹？",
        "将 D10-3 的湿度列与 D03 的允许范围逐帧核对。合成器在 40 s 起将湿度下移 7 个百分点，同时人为增加累计损失。",
        QC, f"7 帧中 {len(bad_rows)} 帧越界，首次为 {bad_rows[0][1]} s、{bad_rows[0][4]}% RH。原滴 A = {problem['metrics'][0]:.3f}%，整滴隔离。",
        "60 s 同时是两个区间的端点。删去一个时刻不能修复另一段，更不能用剩余两滴反推缺失值。",
        "独立生成第 4 滴，保留原滴编号与复测编号的对应关系。",
        table("越界帧", FRAME, bad_rows), dict(type="checkbox", label="原始轨迹保留", value=True), kind="observation")
    add(14, "40% 独立复测", [13], "补充一滴后，能否恢复预设样本数？",
        "沿用 D03 的全部参数，在新位置独立取样。D14-4 只在主分析中接替 D10-3，不改写首轮数据。",
        "w = 40%，名义滴量 5.000 μL，0–120 s。" + QC,
        f"D14-4 七帧合格，A = {repeat['metrics'][0]:.3f}%，B = {repeat['metrics'][1]:.3f}%。40% 组合格数恢复为 3。",
        "复测值接近首轮另外两滴，但跨日差异无法从一滴复测中单独估计。", "将合格轨迹与其余六组合并。", *series_fields([repeat]), kind="experiment")

    groups = {w: [d for d in drops if d["valid"] and d["w"] == w] for w in LEVELS}
    means = {w: summarize(group) for w, group in groups.items()}
    stats = []
    for w, group in groups.items():
        sd = [stdev(col) for col in zip(*(d["metrics"] for d in group))]
        stats.append([w, len(group), *[f"{x:.3f}" for x in [*means[w], *sd]]])
    add(15, "合格轨迹汇总", [12, 14], "复测后每档是否仍有三个独立单位？",
        "以整滴质控标记筛选，按初始质量分数组合。同滴内先算 A、B 和 Δ，再对各组分别求均值与样本标准差 s = √[Σ(xᵢ−均值)²/(n−1)]。",
        "40% 采用 D10-1、D10-2、D14-4。其他组取首轮全部液滴。数值保留三位小数供阅读。",
        f"22 滴中的 21 滴合格，147 帧进入主分析。40% 组的 A 为 {means[40][0]:.3f}%，样本标准差 {stats[4][5]} 个百分点。",
        "s 描述同组滴间离散，不能代表不同批次间的不确定性。", "分三路复核分段差、异常处理和体积读数舍入。",
        table("七组描述统计", ["w (%)", "滴数", *METRICS, "s(A) (百分点)", "s(B) (百分点)", "s(Δ) (百分点)"], stats))
    steps = {w: means[w][0] - means[w-10][0] for w in LEVELS[1:]}
    minimum = min(steps.values())
    paired = min(means[w][2] for w in LEVELS[2:])
    assert min(steps, key=steps.get) == 60 and paired == means[20][2]
    add(16, "两段损失比较", [15], "最弱的相邻增量和配对差分别在哪里？", FORMULA,
        "逐档计算高一档的平均 A 减低一档的平均 A。Δ 按 D02 仅考察 20% 起的五档。",
        f"六个相邻差中最小的是 50% 到 60%，为 {minimum:.3f} 个百分点。五个平均 Δ 的最小值在 20%，为 {paired:.3f} 个百分点。",
        "前段增加逐渐变小。不能从只有七档的曲线认定产生了平台。",
        "将两项最小值送交 D19，与质控及读数误差复核结果合看。",
        table("各档差值", ["w (%)", "A 较低一档增加 (百分点)", "本档平均 Δ (百分点)"],
              [[w, f"{steps[w]:.3f}", f"{means[w][2]:.3f}"] for w in steps]))

    alternatives = [("首轮全保留", four[:3]), ("只排除超限滴", four[:2]), ("预定主分析", groups[40]), ("四滴全保留", four)]
    sensitivity = [[name, len(items), f"{summarize(items)[0]:.3f}", f"{means[50][0]-summarize(items)[0]:+.3f}"]
                   for name, items in alternatives]
    assert summarize(four[:3])[0] > means[50][0] > means[40][0]
    add(17, "异常敏感性", [15], "保留超限滴会改变 40% 与 50% 的排序吗？",
        "固定 50% 组，用四种不同口径重算 40% 组。以 50% 减 40% 的 A 均值差作为方向指标。",
        f"50% 组 A = {means[50][0]:.3f}%。保留所有原始数据，仅切换统计纳入方式。",
        f"首轮全保留时差值为 {sensitivity[0][3]} 个百分点。按预案复测后为 {sensitivity[2][3]} 个百分点，排序翻转。",
        "主分析依照事先限定的湿度范围，不能依据想要的排序决定剔除哪一滴。",
        "在结论旁并列呈现首轮与复测口径。", table("40% 与 50% 对照", ["40% 处理口径", "滴数", "A₄₀ (%)", "A₅₀−A₄₀ (百分点)"], sensitivity))

    intervals = {w: bounds(group) for w, group in groups.items()}
    worst_step = min(intervals[w][0][0] - intervals[w-10][0][1] for w in LEVELS[1:])
    worst_pair = min(intervals[w][2][0] for w in LEVELS[2:])
    assert minimum >= worst_step >= .50 and paired >= worst_pair >= 4
    add(18, "末位舍入检验", [15], "只考虑末位舍入时，两条判定线会被跨越吗？",
        "对 V₀、V₆₀、V₁₂₀ 各加减 0.0005 μL，枚举 8 个端点组合，在每滴取指标上下界。相邻差下界取高浓度下界减低浓度上界。",
        "每滴同时改变三个读数，A 与 B 共用同一个 V₀ 和 V₆₀。只对 21 条合格轨迹计算。",
        f"最小相邻增量下界 {worst_step:.3f} 个百分点。20% 及以上最小平均 Δ 下界 {worst_pair:.3f} 个百分点。",
        "这些界限只针对显示精度。未包含标尺系统误差、湿度扰动或抽样变异。",
        "将舍入下界带入 D19 并注明适用范围。",
        table("组均值舍入区间", ["w (%)", "A 下界 (%)", "A 上界 (%)", "Δ 下界 (百分点)", "Δ 上界 (百分点)"],
              [[w, *[f"{x:.3f}" for i in (0, 2) for x in intervals[w][i]]] for w in LEVELS]))
    add(19, "三路结果合判", [16, 17, 18], "在预设质控条件下，两条判据是否同时满足？",
        "先看 D16 的两项最小值，再用 D18 的保守界复核。D17 作为对照，展示纳入超限滴的后果。",
        RULE, f"主分析两项均通过。最小增量 {minimum:.3f}，最小平均分段差 {paired:.3f} 个百分点。首轮全保留时第一项不通过。",
        "显示精度不足以改变结论，但湿度异常如何处理可以改变浓度排序。",
        "将判定限定在合成样本和指定时间窗。",
        table("判据核对（百分点）", ["指标", "门槛", "主分析", "舍入下界", "判断"],
              [["相邻增量", "0.500", f"{minimum:.3f}", f"{worst_step:.3f}", "通过"],
               ["配对差", "4.000", f"{paired:.3f}", f"{worst_pair:.3f}", "通过"]]))
    add(20, "结论边界", [19], "能从体积轨迹判定是哪种组分先蒸发吗？",
        "回看采集清单。P01、P02 仅用来提示温度、铺展和回缩等变量，当前记录没有组分随时间的直接读数。",
        "一个批次、一个温度设定、每档三滴。浓度与采集日期的顺序重合，无法估计跨批次重现性。",
        "只支持该合成数据中的分段描述。缺少独立组成信号和接触线轨迹，不作机理或统计显著性判断。",
        "即使体积减少减慢，也可能对应接触面积变化。生成器已预设曲线，不能把合成趋势当作独立实证。",
        "设计跨日随机化和同步轮廓记录。",
        dict(type="multiple", label="待补信息", options=["批次", "接触线", "组成信号"], value=["批次", "接触线", "组成信号"]))
    add(21, "下一轮验证方案", [20], "怎样拆分采集日期与浓度的影响？",
        "下一轮拟选 0%、40%、50%、60%，三天分别配独立批次。每一天随机排列浓度，每个浓度取三滴，同步记录接触半径与组成信号。",
        "仍用两个 60 s 窗口和既定环境门槛。每一天均覆盖四档，把日期作为区组。",
        "计划 3 天 × 4 档 × 3 滴 = 36 滴，按七帧计算共 252 帧。尚未产生任何新读数。",
        "同批滴间变异和跨日批间变异分开报告。这个设计不能单独分离日期与批次。",
        "下一轮开始前确定组成信号的校准方案和采集顺序。", number("计划滴数", "滴", 36), number("计划帧数", "帧", 252))
    add(22, "结论与归档", [21], QUESTION,
        "沿 D19 回看三路核验。原始文件 /demo/data/D-droplets.csv 按液滴编号和时间排序。D10-3 与 D14-4 各自保留七帧。",
        "合成样本，0% 至 60% 共七档，0–60 s 和 60–120 s 均按初始体积归一化。每档 3 滴纳入主分析。",
        f"A 均值从 {means[0][0]:.3f}% 升至 {means[60][0]:.3f}%。20% 及以上各档后段低于前段至少 {paired:.3f} 个百分点。两项预设判据通过。",
        "这一结果依赖湿度质控。首轮异常值足以改变 40% 和 50% 的排序，不能外推至真实蒸发机理。",
        "按 D21 验证跨日重现性。重新分析时保留超限滴单独对照。",
        number("生成种子", "无量纲", SEED), number("原始帧数", "帧", 154),
        dict(type="text", label="原始数据文件", value="D-droplets.csv"))
    assert len(records) == 22
    return records


MARKER = str(uuid5(NAMESPACE_URL, "lumenesis-demo/D/ethanol-water/20261231"))
TABLES = ("projects", "record_templates", "records", "record_revisions", "project_papers", "operations")


def stage(folder, records, papers, check):
    """Only the temporary database runs application startup, migrations and TestClient."""
    source = folder / "new.db"
    os.environ["GEWULAB_DATABASE_URL"] = "sqlite:///" + source.as_posix()
    os.environ["LLM_BASE_URL"] = "offline"
    os.environ["LLM_API_KEY"] = os.environ["DASHSCOPE_API_KEY"] = ""
    os.chdir(BACKEND)
    sys.path.insert(0, str(BACKEND))
    from alembic import command
    from alembic.config import Config
    from fastapi.testclient import TestClient
    from app.database import engine
    from app.main import app

    def post(path, **data):
        response = api.post("/api/v1/" + path, json={"request_id": str(uuid4()), **data})
        if not response.is_success:
            raise RuntimeError(f"{path}: {response.text}")
        return response.json()

    try:
        command.upgrade(Config("alembic.ini"), "head")
        with TestClient(app) as api:
            if check:
                with closing(sqlite3.connect(source)) as db, closing(sqlite3.connect(folder / "test.db")) as dest:
                    db.backup(dest)
            pid = post("projects", request_id=MARKER, name=NAME, goal=QUESTION, criteria=RULE,
                       description="合成研究路径 D01–D22。七档乙醇质量分数，每滴七帧。沿 D10 → D13 → D14 检查异常，"
                                   "在 D19 核对三路结论。P01 与 P02 仅作背景。原始数据 /demo/data/D-droplets.csv")["id"]
            url = "/api/v1/projects/" + pid
            for paper in papers:
                path = PUBLIC / paper["file"]
                with path.open("rb") as pdf:
                    res = api.post(url + "/literature", data={"title": paper["title"]},
                                   files={"file": (path.name, pdf, "application/pdf")})
                res.raise_for_status()
                assert res.json()["pages"] == paper["pages"]
            for item in templates():
                assert post("record-templates", **item)["fields"] == item["fields"]
            ids = {}
            for i, (parents, data) in records.items():
                row = post("records", project_id=pid, predecessor_ids=[ids[j] for j in parents], **data)
                ids[i] = row["id"]
                saved = post("records/" + ids[i] + "/submit", expected_version=row["version"])
                assert saved["status"] == "submitted" and saved["fields"] == data["fields"]
            items = api.get(url + "/insights").json()["items"]
            assert len(items) == len(records)
            for i, item in enumerate(reversed(items), 1):
                assert item["record_id"] == ids[i] and item["predecessor_ids"] == [ids[p] for p in records[i][0]]
            evidence = api.get(url + "/literature/evidence").json()["items"]
            print("记录", len(items), "前序边", sum(len(r["predecessor_ids"]) for r in items),
                  "文献关联", sum(len(row["passages"]) for row in evidence), "初评分", [r["score"] for r in reversed(items)])
    finally:
        engine.dispose()
    return source


def insert_case(source, target, existing_record=None):
    """All new rows enter the destination in one transaction. No UPDATE, REPLACE or schema changes."""
    with closing(sqlite3.connect(target.as_uri() + "?mode=rw", uri=True)) as db, db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("ATTACH DATABASE ? AS incoming", (source.as_uri() + "?mode=ro",))
        db.execute("BEGIN IMMEDIATE")
        if existing_record and not db.execute("SELECT 1 FROM main.records WHERE id=?", (existing_record,)).fetchone():
            raise RuntimeError("演示库与原 A 课题清单不匹配，未导入。")
        if db.execute("SELECT * FROM main.alembic_version").fetchall() != db.execute("SELECT * FROM incoming.alembic_version").fetchall():
            raise RuntimeError("请先备份并升级演示库。")
        prior = db.execute("SELECT response FROM main.operations WHERE id=?", (MARKER,)).fetchone()
        if prior:
            print("已导入，保持原有内容。")
            return json.loads(prior[0])["id"]
        if db.execute("SELECT 1 FROM main.projects WHERE name=?", (NAME,)).fetchone():
            raise RuntimeError("发现同名课题，未导入。")
        for table_name in TABLES:
            columns = [r[1] for r in db.execute(f"PRAGMA incoming.table_info({table_name})")]
            names = ", ".join(f'"{name}"' for name in columns)
            db.execute(f"INSERT INTO main.{table_name} ({names}) SELECT {names} FROM incoming.{table_name}")
        if db.execute("PRAGMA main.foreign_key_check").fetchone() or db.execute("PRAGMA main.integrity_check").fetchone() != ("ok",):
            raise RuntimeError("完整性核验失败，已撤销导入。")
        return db.execute("SELECT id FROM incoming.projects").fetchone()[0]


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--export", action="store_true", help="仅生成或核对 CSV")
    mode.add_argument("--check", action="store_true", help="在两个临时库核验导入及重跑")
    mode.add_argument("--import-demo", action="store_true", help="向停机且已升级的演示库增量导入")
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError("请勿使用 -O 跳过自检。")
    drops = sample()
    validate(drops)
    records = notebook(drops)
    content = csv_data(drops)
    if args.export and not CSV.exists():
        with CSV.open("xb") as f:
            f.write(content)
    if not CSV.exists() or CSV.read_bytes() != content:
        raise RuntimeError("CSV 不存在或与生成值不一致。先用 --export 导出，已有文件不会被覆盖。")
    print("D 课题：22 滴，154 帧，21 滴纳入主分析。", records[19][1]["results"])
    if args.export:
        return
    old = json.loads((PUBLIC / "manifest.json").read_text(encoding="utf-8"))["projects"][0]
    assert old["code"] == "A" and [paper["id"] for paper in old["papers"]] == ["P01", "P02"]
    with TemporaryDirectory(prefix=".droplets-check-", dir=HERE) as tmp:
        folder = Path(tmp)
        source = stage(folder, records, old["papers"], args.check)
        if args.check:
            target = folder / "test.db"
            pid = insert_case(source, target)
            assert insert_case(source, target) == pid
            with closing(sqlite3.connect(target)) as db:
                counts = [db.execute(f"SELECT count(*) FROM {table}").fetchone()[0] for table in TABLES]
                assert counts == [1, 2, 22, 44, 2, 47], counts
                print("仅临时库测试通过。课题 / 模板 / 记录 / 修订 / 文献 / 操作", counts)
        else:
            target = HERE / "runtime" / "demo.db"
            if (target.with_name("processes.json").exists() or not target.is_file()
                    or target.resolve() != target or target.stat().st_nlink != 1):
                raise RuntimeError("请先停止演示服务，并确认使用的是独立演示库。")
            pid = insert_case(source, target, old["points"][0]["recordUrl"].split("/")[-1])
            print("http://127.0.0.1:5181/projects/" + pid)


if __name__ == "__main__":
    run()
