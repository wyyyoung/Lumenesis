"""Deterministic calculations on one confirmed table, with zero-based source rows."""
from collections import defaultdict
from fractions import Fraction
import re
from typing import Literal

from pydantic import ConfigDict, FiniteFloat

from .schemas import Input, Label

UNKNOWN = {"", "-", "—", "?", "？", "未知", "不明", "未注明", "待核对", "未确认", "不详", "缺失", "na", "n/a", "unknown"}


class Mapping(Input):
    model_config = ConfigDict(str_strip_whitespace=True, str_max_length=2000)
    entity: Label
    value: Label
    unit: Label
    operation: Literal["mean", "retention", "ratio", "difference"] = "mean"
    group: str = ""
    pair: str = ""
    control: str = ""
    comparison: str = ""
    comparison_entity: str = ""
    baseline: str = ""
    time: str = ""
    target_time: str = ""
    base_time: str = ""
    unit_column: str = ""
    method: str = ""
    method_value: str = ""
    quality: str = ""
    reported: str = ""
    comparison_reported: str = ""
    threshold: FiniteFloat | None = None
    direction: Literal["gte", "lte"] = "gte"

    def validate_columns(self, columns):
        roles = [self.entity, self.value, self.group, self.comparison, self.comparison_entity,
                 self.baseline, self.time, self.method, self.unit_column, self.quality, self.reported,
                 self.comparison_reported]
        names = [name for name in roles if name]
        if any(name not in columns for name in names + ([self.pair] if self.pair else [])):
            raise ValueError("列名有变化，请重新确认映射")
        if len(names) != len(set(names)) or (self.pair in names and self.pair != self.entity):
            raise ValueError("列角色重复，配对键可以与独立样本列相同")
        if self.comparison and (self.group or self.control):
            raise ValueError("请在同一行两列配对、分行分组之间选择一种")
        if (self.comparison_entity or self.comparison_reported) and not self.comparison:
            raise ValueError("请先指定对照列")
        if self.control and not (self.group and self.pair):
            raise ValueError("分行配对需要组别和配对键")
        if self.pair and not (self.control or self.comparison):
            raise ValueError("请指定对照组或同一行的对照列")
        if bool(self.time) != bool(self.target_time):
            raise ValueError("请同时指定时间列和比较时点")
        if bool(self.method) != bool(self.method_value):
            raise ValueError("请同时指定方法列和可比较的方法")
        if self.operation == "mean" and (self.baseline or self.base_time):
            raise ValueError("直接求均值不使用基线")
        if self.operation != "mean" and not (bool(self.baseline) ^ bool(self.base_time)):
            raise ValueError("请指定基线列或基线时点，二选一")
        if self.base_time and (not self.time or self.base_time == self.target_time):
            raise ValueError("请选择两个不同的时点")
        if self.unit.lower() in UNKNOWN:
            raise ValueError("请确认单位，纯数值可填“无量纲”")
        for name in [self.value, self.comparison, self.baseline]:
            suffix = re.search(r"[（(\[［]([a-zA-Zµμ%％°℃/0-9·.²³⁻ -]+)[）)\]］]$", name)
            if suffix and suffix[1].strip().replace("％", "%") != self.unit.replace("％", "%"):
                raise ValueError("列名中的单位与指定读数单位不同，不能直接合并或换算")


def number(raw):
    text = raw.strip()
    if text in {"", "未测", "待测", "未检测", "-", "—", "NA", "N/A"}:
        raise ValueError("未测或缺读数")
    if not re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d{1,2})?", text, re.ASCII) or len(text) > 36:
        raise ValueError("非有效读数（" + text[:24] + "）")
    return Fraction(text)


def mean(items):
    return sum(items) / len(items)


def meets_threshold(result, threshold, direction):
    """Compare the original fraction, including when a displayed value rounds to the limit."""
    value = Fraction(result.get("exact") or str(result["value"]))
    limit = Fraction(str(threshold))
    return value >= limit if direction == "gte" else value <= limit


def metric(operation, reading, baseline=None):
    if operation == "mean":
        return reading
    if operation == "difference":
        return reading - baseline
    if not baseline:
        raise ValueError("基线为零，无法计算比值")
    return reading / baseline * (100 if operation == "retention" else 1)


def metric_info(operation, input_unit):
    formula = {"mean": "样本读数", "ratio": "读数 ÷ 基线", "retention": "读数 ÷ 基线 × 100",
               "difference": "读数 − 基线"}[operation]
    unit = {"retention": "%", "ratio": "无量纲"}.get(operation, input_unit)
    if operation == "difference" and unit in {"%", "％"}:
        unit = "百分点"
    return formula, unit


def compute(field, spec: Mapping):
    """Collapse technical repeats per entity before aggregating or pairing."""
    rows = [dict(zip(field["columns"], row)) for row in field.get("value", [])]
    readings = defaultdict(list)
    issues = defaultdict(list)
    excluded = []
    samples = defaultdict(list)
    conflicts = defaultdict(list)
    formula, unit = metric_info(spec.operation, spec.unit)

    def reject(group, indices, reason, category="缺项待核对"):
        excluded.append(dict(group=group, rows=indices, reason=reason, category=category))
        if category != "仅供线索":
            issues[group].append(f"第 {', '.join(str(i + 1) for i in indices)} 行，{reason}")

    sides = [(spec.value, spec.entity, spec.reported)]
    if spec.comparison:
        sides.append((spec.comparison, spec.comparison_entity or spec.entity, spec.comparison_reported))
    for index, raw in enumerate(rows):
        cells = {k: v.strip() for k, v in raw.items()}
        for column, identity, reported in sides:
            group = column if spec.comparison else cells.get(spec.group, "全部样本")
            entity = cells[identity]
            point = cells.get(spec.time, "")
            pair = cells.get(spec.pair, entity)
            if spec.time and point and point not in {spec.target_time, spec.base_time}:
                reject(group, [index], "非选定时点", "仅供线索")
                continue
            if any(v.lower() in UNKNOWN for v in (entity, pair, group)) or (spec.time and point.lower() in UNKNOWN):
                reject(group or "组别未知", [index], "缺少样本、组别、时点或配对键")
                continue
            if spec.method and (cells[spec.method] != spec.method_value or spec.method_value.lower() in UNKNOWN):
                reject(group, [index], "方法不同或未注明，请复核", "不可比较")
                continue
            if spec.unit_column and cells[spec.unit_column] != spec.unit:
                reject(group, [index], "单位不同或未注明，请复核", "不可比较")
                continue
            if spec.quality and cells[spec.quality].lower() not in {"有效", "正常", "合格", "通过", "ok", "valid"}:
                reject(group, [index], "质量状态为" + (cells[spec.quality] or "未知"), "不可比较")
                continue
            try:
                value = number(cells[column])
                base = number(cells[spec.baseline]) if spec.baseline else None
            except ValueError as exc:
                reject(group, [index], str(exc))
                continue
            readings[group, entity].append((index, point, value, base, pair, reported))

    for (group, entity), data in readings.items():
        indices = [item[0] for item in data]
        if len({item[4] for item in data}) != 1:
            reject(group, indices, "同一样本对应多个配对键")
            continue
        target = [item for item in data if item[1] == spec.target_time]
        bases = [item[3] for item in data] if spec.baseline else [
            item[2] for item in data if spec.base_time and item[1] == spec.base_time]
        if not target or (spec.operation != "mean" and not bases):
            reject(group, indices, "缺少目标时点或同一样本的基线")
            continue
        raw = mean([item[2] for item in target])
        try:
            value = metric(spec.operation, raw, mean(bases) if bases else None)
        except ValueError as exc:
            reject(group, indices, str(exc), "不可比较")
            continue
        samples[group].append(dict(entity=entity, key=data[0][4], rows=indices, value=value))
        # Compare an explicitly mapped reported value at its stated decimal precision.
        reported = target[0][5]
        if reported:
            for i, *_ in target:
                saved = rows[i][reported].strip().rstrip("%％")
                try:
                    stated = number(saved)
                except ValueError:
                    continue
                if abs(stated - value) > Fraction(1, 2 * 10 ** len(saved.partition(".")[2])):
                    conflicts[group].append(dict(row=i, column=reported, reported=saved, computed=float(value)))

    def summary(group, items, expression, result_unit, problems):
        value = mean([item["value"] for item in items]) if items else None
        passed = None
        if value is not None and not problems and spec.threshold is not None:
            passed = meets_threshold({"value": value}, spec.threshold, spec.direction)
        return dict(group=group, unit=result_unit, n=len(items), formula=expression, direction=spec.direction,
                    exact=str(value) if value is not None else None,
                    threshold=spec.threshold, passed=passed, value=float(value) if value is not None else None,
                    rows=sorted({i for item in items for i in item["rows"]}),
                    samples=[{**item, "value": float(item["value"])} for item in items],
                    issues=problems, status="ok" if items and not problems else "incomplete",
                    conflicts=conflicts[group])

    groups = sorted(set(issues) | set(samples) | {entry["group"] for entry in excluded})
    if not groups:
        issues["全部样本"].append("没有符合条件的读数，请核对列和时点")
        groups = list(issues)
    for group in groups:
        if not samples[group] and not issues[group]:
            issues[group].append("没有选定时点的有效读数")
    output = [summary(g, samples[g], "独立样本均值（" + formula + "）", unit, issues[g]) for g in groups]
    control = spec.comparison or spec.control
    if control:
        lookup = defaultdict(list)
        for group, items in samples.items():
            for item in items:
                lookup[group, item["key"]].append(item)
        for group in groups:
            if group == control:
                continue
            differences = []
            missing = []
            for key in sorted({item["key"] for item in samples[group] + samples[control]}):
                a, b = lookup[group, key], lookup[control, key]
                if len(a) != 1 or len(b) != 1:
                    missing.append(f"{key} 缺少配对或存在重复配对键")
                    continue
                differences.append(dict(entity=key, key=key, rows=sorted(set(a[0]["rows"] + b[0]["rows"])),
                                        value=a[0]["value"] - b[0]["value"]))
            if not differences:
                missing.append("没有完整配对")
            if issues[group] or issues[control]:
                missing.append("部分原始读数待核对")
            if differences:
                avg = mean([item["value"] for item in differences])
                for item in differences:
                    item["opposite"] = item["value"] * avg < 0
            result = summary(f"{group} − {control}", differences, "同源配对差值的均值",
                             "百分点" if unit in {"%", "％"} else unit, missing)
            # A concentration or retention threshold is not a paired-difference threshold.
            result.update(threshold=None, passed=None)
            output.append(result)
    for result in output:
        result["excluded"] = [item for item in excluded if item["group"] == result["group"]]
    return output
