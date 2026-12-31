"""Generate the local teaching dataset through Lumenesis's normal record API."""
import csv
import json
import os
import random
import sys
from math import exp, pi
from pathlib import Path
from statistics import mean, stdev
from tempfile import TemporaryDirectory
from uuid import uuid4

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parent / "backend"
PUBLIC = HERE / "public"
DB = HERE / "runtime" / "demo.db"
SEED = 20261230


def paper(number, ref, title, authors, year, pages, note):
    file = f"papers/{number:02}-{ref.replace('/', '-')}.pdf"
    with (PUBLIC / file).open("rb") as pdf:
        assert pdf.read(5) == b"%PDF-", file
    return dict(id=f"P{number:02}", title=title, authors=authors, year=year, pages=pages,
                file=file, url="https://arxiv.org/abs/" + ref, note=note)


TOPICS = [
    dict(code="A", title="乙醇水滴的早期蒸发", csv="data/A-evaporation.csv", focus=4,
         question="乙醇含量越高，前 60 秒的体积损失就越大吗？",
         xLabel="乙醇质量分数（%）", yLabel="60 秒体积损失率（%）",
         model="空气和基底均为 25 °C，相对湿度 45%，初始体积 5 μL。设损失率 L(%) = 4.5 + 17(1 − e⁻ʷ⁄²⁸)，w 取 0 到 60，另加随机扰动。",
         papers=[
             paper(1, "1907.05858", "Evaporation of ethanol-water droplet at different substrate temperatures and compositions",
                   "P. Gurrala 等", 2019, 35, "从实验设计入手，了解作者如何区分基底温度与初始组成对液滴蒸发的影响。"),
             paper(2, "2009.10419", "Spreading and retraction dynamics of sessile evaporating droplets comprising volatile binary mixtures",
                   "A. G. L. Williams 等", 2020, 46, "对照论文中的铺展和回缩过程，思考只记录体积会遗漏哪些界面行为。"),
         ]),
    dict(code="B", title="甘油水溶液中的示踪粒子扩散", csv="data/B-diffusion.csv", focus=3,
         question="温度和粒径固定时，黏度如何影响模型中的扩散系数？",
         xLabel="甘油质量分数（%）", yLabel="扩散系数 D（μm²/s）",
         model="298.15 K，球形粒子半径 100 nm。黏度设为 0.89 exp(0.019w + 0.00036w²) mPa·s 并加入扰动，w 取 0 到 60。按 D = kᵦT/(6πηr) 换算。",
         papers=[
             paper(3, "cond-mat/0611529", "The Stokes-Einstein Relation in Supercooled Aqueous Solutions of Glycerol",
                   "B. Chen、E. E. Sigmund、W. P. Halperin", 2006, 10, "作者研究过冷溶液的分子扩散。本演示改用常温下的球形示踪粒子，两者数值不宜直接比较。"),
             paper(4, "2407.05812", "Anomalous behaviour of transport properties in a supercooled water-glycerol mixture",
                   "A. Zaragoza 等", 2024, 18, "查阅过冷体系的分子动力学研究，了解扩散和黏度何时会偏离简单关系。"),
         ]),
    dict(code="C", title="乙醇水溶液的表面张力", csv="data/C-surface-tension.csv", focus=4,
         question="在所选组成中，哪一组的表面张力最偏离两端点之间的直线？",
         xLabel="乙醇摩尔分数（%）", yLabel="表面张力 γ（mN/m）",
         model="298.15 K，x 为乙醇摩尔分数（0 到 1）。γ = 72 − 49.5(1 − exp(−5x))/(1 − exp(−5))，另加随机扰动。参照线为 72 − 49.5x。",
         papers=[
             paper(5, "2406.18707", "Molecular dynamics simulations of water-ethanol mixtures. I. Composition trends in thermodynamic properties",
                   "D. Benavides Bautista、M. Aguilar、O. Pizio", 2024, 18, "可从 PDF 第 11 至 13 页查看表面张力和组成的关系，注意区分分子模拟与实验。"),
             paper(6, "2002.10407", "Surface jets and internal mixing during the coalescence of impacting and sessile droplets",
                   "T. C. Sykes 等", 2020, 18, "查阅表 I 的液体性质，思考表面张力差如何影响两滴液体合并时的内部混合。"),
         ]),
]


def simulate(code, x, rng):
    if code == "A":
        losses = [round(4.5 + 17 * (1 - exp(-x / 28)) + rng.gauss(0, .3)
                        + (6 if x == 40 and j == 2 else 0), 2) for j in range(3)]
        return losses, [round(5 * (1 - loss / 100), 4) for loss in losses]
    if code == "B":
        eta = [round(.89 * exp(.019 * x + .00036 * x**2) * rng.gauss(1, .015), 5) for _ in range(3)]
        return [round(1.380649e-23 * 298.15 / (6 * pi * v * 1e-3 * 100e-9) * 1e12, 4) for v in eta], eta
    gamma = 72 - 49.5 * (1 - exp(-5 * x / 100)) / (1 - exp(-5))
    return [round(gamma + rng.gauss(0, .2), 2) for _ in range(3)], [round(72 - 49.5 * x / 100, 3)] * 3


# A brief notebook story for each condition, with some questions deliberately left open.
NOTES = {
    "A": [
        ("纯水基线", "固定初始体积，把第一分钟的损失作为后续各组的参照。", "对比 10% 组的损失率。"),
        ("少量乙醇", "第一组混合液，先核对初始体积是否一致。", ""),
        ("重复性", "比较三次读数的极差，留意组内波动。", "核对 60 秒体积与损失率能否相互换算。"),
        ("中段斜率", "只看相邻两组的差值，不能推断整个浓度区间的斜率。", ""),
        ("异常复核", "第 3 次特意加了 6 个百分点，图中保留全部读数。", "分别计算保留和暂时排除第 3 次的均值，再与 50% 组比较。"),
        ("趋势反转", "回看 40% 组的三个重复值，再判断均值的先后顺序。", "比较两组中位数的顺序。"),
        ("区间上限", "曲线趋缓由饱和函数设定，无法据此推断真实蒸发机制。", "若要检验机制，还需收集液滴轮廓随时间的变化。"),
    ],
    "B": [
        ("参照介质", "纯水端点用于核对黏度单位和粒子半径。", "确认 mPa·s 转 Pa·s 的换算。"),
        ("低黏度组", "先查看 CSV 中与每次扩散系数对应的黏度。", ""),
        ("量纲核对", "注意半径为 100 nm，不能把直径代入公式。", "核对从 m²/s 到 μm²/s 的换算。"),
        ("反比关系", "每一对 D 与 η 的乘积应接近常数，偏差来自舍入。", "逐次计算 Dη，比较三个乘积。"),
        ("逐次换算", "先对各次黏度取倒数再平均，与先平均再取倒数会有差别。", ""),
        ("慢扩散组", "扩散系数较小时，用相对波动比较不同组更直观。", "比较各组标准差与均值的比。"),
        ("边界条件", "该曲线预先采用了反比关系，不能用它独立验证这一关系。", "对照 P03 和 P04，确认过冷分子体系与本模型的差别。"),
    ],
    "C": [
        ("水端点", "用设定端点作参照，扰动后的均值可以略偏离参照线。", "核对横轴使用摩尔分数。"),
        ("低含量响应", "与 0% 组一起观察起始区间。", ""),
        ("初段弯曲", "组成点并非等距，比较斜率要除以摩尔分数差。", "比较前两个区间的单位组成降幅。"),
        ("曲线偏差", "参照线只连接模型的两个设定端点。", ""),
        ("偏差复核", "用各组均值减去同一组成的参照值，再比较偏差的绝对值。", "在 20% 和 40% 之间增加模拟点，核对偏差峰值的位置。"),
        ("富乙醇区", "曲线逐渐靠近乙醇端点，纵坐标仍是表面张力。", ""),
        ("乙醇端点", "两个端点都接近参照线，无法单靠端点分辨中间的弯曲。", "比较全部七组，标出偏差绝对值最大的采样点。"),
    ],
}
CONDITIONS = {
    "A": "初始体积 5 μL，空气和基底均为 25 °C，相对湿度 45%，60 秒后读数",
    "B": "温度 298.15 K，示踪粒子半径 100 nm，黏度以 mPa·s 记录",
    "C": "温度 298.15 K，参照端点 72 和 22.5 mN/m",
}
AUX = {"A": "60 秒后体积（μL）", "B": "动力黏度（mPa·s）", "C": "线性参照值（mN/m）"}


def document(*lines):
    return {"type": "doc", "content": [
        {"type": "paragraph", "content": [{"type": "text", "text": line}]} for line in lines
    ]}


def summary(code, points):
    if code == "A":
        p = points[4]
        return (f"40% 组的均值为 {p['mean']:.2f}%，高于 50% 组的 {points[5]['mean']:.2f}%。"
                f"只看前两次，40% 组均值为 {mean(p['values'][:2]):.3f}%，顺序反转。第三次为人为设置的异常值。组间差距远小于组内波动，不能据此认定趋势反转。")
    if code == "B":
        return (f"甘油质量分数从 0% 增至 60% 时，扩散系数均值从 {points[0]['mean']} 降至 "
                f"{points[-1]['mean']} μm²/s。反比关系由公式给定，不能用本组数据验证公式。")
    deviation, x = max((abs(p["mean"] - (72 - .495 * p["x"])), p["x"]) for p in points)
    return f"七个采样点中，乙醇摩尔分数 {x}% 时偏差最大，均值与参照线相差 {deviation:.2f} mN/m。峰值的位置还会受采样间距影响。"


def import_papers(api, pid, papers):
    for paper in papers:
        path = PUBLIC / paper["file"]
        with path.open("rb") as pdf:
            res = api.post(f"/api/v1/projects/{pid}/literature", data={"title": paper["title"]},
                           files={"file": (path.name, pdf, "application/pdf")})
        res.raise_for_status()
        assert res.json()["pages"] == paper["pages"]


def seed(api, topic, rng, folder):
    def post(path, **payload):
        response = api.post("/api/v1/" + path, json={"request_id": str(uuid4()), **payload})
        if not response.is_success:
            raise RuntimeError(f"{path}: {response.text}")
        return response.json()

    code, title = topic["code"], topic["title"]
    x_label, y_label = topic["xLabel"], topic["yLabel"]
    refs = "、".join(p["id"] for p in topic["papers"])
    project = post("projects", name=f"{code} · {title}（合成演示）", goal=topic["question"],
                   description=f"{topic['question']} 参考 {refs}，各组为模拟数据。",
                   criteria="每组保留三次重复读数、均值和样本标准差，区分模型设定和观测结论。")
    pid = project["id"]
    import_papers(api, pid, topic["papers"])
    post("record-templates", name=title, body=document("样品编号与来源：", "本组问题：", "参考文献："),
         conditions=f"{x_label}：\n{CONDITIONS[code]}",
         results=f"{AUX[code]}：\n{y_label} 三次读数：\n均值与样本标准差：",
         thoughts="与参照组的差别：\n异常及其影响：", next_steps="需要复核的条件：")
    points, rows = [], []
    xs = [0, 5, 10, 20, 40, 70, 100] if code == "C" else range(0, 61, 10)
    for i, x in enumerate(xs):
        label, note, plan = NOTES[code][i]
        group = f"{code}{i + 1:02}"
        name = f"{group} · {x}% {label}（合成）"
        values, aux = simulate(code, x, rng)
        digits = 4 if code == "B" else 2
        avg, sd = round(mean(values), digits), round(stdev(values), digits)
        result = f"{y_label}：{'、'.join(map(str, values))}。均值 {avg}，样本标准差 {sd}。"
        if code == "C":
            result += f"相对参照线的有符号偏差为 {avg - aux[0]:+.2f} mN/m。"
        if i in (2, 3, 5, 6):
            diff = avg - points[i - 1]["mean"]
            result += f"与上一组相比，均值{'升高' if diff > 0 else '下降'}了 {abs(diff):.{digits}f}。"
        record = post("records", project_id=pid, title=name, experiment_date=f"2026-11-{7 * 'ABC'.index(code) + i + 1:02}",
                      body=document(f"合成演示 · {group}。文献 {refs} 仅作背景，日期与读数均为模拟。",
                                    topic["question"], f"{AUX[code]}：{'、'.join(map(str, aux))}。", topic["model"]),
                      conditions=f"{x_label} = {x}，{CONDITIONS[code]}，重复 3 次。",
                      results=result, thoughts=note if i != 1 else "", next_steps=plan)
        rid = record["id"]
        if i not in (1, 4):
            post(f"records/{rid}/submit", expected_version=record["version"])
        points.append(dict(x=x, mean=avg, sd=sd, values=values, recordTitle=name, recordUrl=f"/records/{rid}", note=note))
        for j, value in enumerate(values):
            flag = "人为偏移 +6 个百分点" if group == "A05" and j == 2 else ""
            rows.append(["合成演示", group, x, j + 1, value, aux[j], avg, sd, flag, CONDITIONS[code], refs, rid, SEED])

    scores = api.get(f"/api/v1/projects/{pid}/insights").json()["items"]
    assert len(scores) == 7 and all(s["manual_score"] is None for s in scores)
    print(code, "Agent", sorted(s["score"] for s in scores))
    focus = points[topic["focus"]]["recordUrl"].split("/")[-1]
    topic.update(points=points, summary=summary(code, points), href=f"/projects/{pid}?record={focus}")
    print(topic["summary"])
    with (folder / topic["csv"]).open("w", encoding="utf-8-sig", newline="") as out:
        writer = csv.writer(out)
        writer.writerow(["来源", "组别", x_label, "重复序号", y_label, AUX[code], "组均值", "样本标准差",
                         "异常标注", "模拟条件", "背景文献", "记录ID", "随机种子"])
        writer.writerows(rows)


def build():
    DB.parent.mkdir(exist_ok=True)
    (PUBLIC / "data").mkdir(exist_ok=True)
    outputs = [Path(t["csv"]) for t in TOPICS] + [Path("manifest.json")]
    if DB.exists() or any((PUBLIC / file).exists() for file in outputs):
        raise SystemExit("已有演示库或数据文件，为保留本地修改已停止生成。")
    with TemporaryDirectory(dir=DB.parent) as staging:
        folder = Path(staging)
        (folder / "data").mkdir()
        os.environ["GEWULAB_DATABASE_URL"] = "sqlite:///" + (folder / "demo.db").as_posix()
        os.environ["LLM_BASE_URL"] = "offline"
        sys.path.insert(0, str(BACKEND))
        os.chdir(BACKEND)
        from alembic import command
        from alembic.config import Config
        from fastapi.testclient import TestClient
        from app.database import engine
        from app.main import app

        rng = random.Random(SEED)
        try:
            command.upgrade(Config("alembic.ini"), "head")
            with TestClient(app) as api:
                for topic in TOPICS:
                    seed(api, topic, rng, folder)
        finally:
            engine.dispose()
        manifest = dict(seed=SEED, synthetic=True, projects=TOPICS)
        (folder / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        for file in outputs:
            (folder / file).rename(PUBLIC / file)
        (folder / "demo.db").rename(DB)


if __name__ == "__main__":
    build()
