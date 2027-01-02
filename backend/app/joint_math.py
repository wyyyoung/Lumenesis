"""Combine confirmed, same-schema readings. All joins use exact keys, never row order."""
from collections import defaultdict
from typing import Literal

from pydantic import Field

from .calculation_math import Mapping, UNKNOWN, mean, meets_threshold, metric, metric_info, number
from .schemas import Label


class JointMapping(Mapping):
    mode: Literal["entity", "source"]
    batch: str = ""
    condition_entity: str = ""
    condition_batch: str = ""
    additional_times: list[Label] = Field(default_factory=list, max_length=20)

    def validate_scope(self, readings, conditions):
        if self.comparison or self.comparison_entity or self.reported or self.comparison_reported:
            raise ValueError("跨表按分组列比较，请在单表中核对各列原填值")
        if conditions:
            if not self.condition_entity or bool(self.batch) != bool(self.condition_batch):
                raise ValueError("请在条件表和读数表中分别确认实物编号、轮次或批次")
            if not self.pair and not self.group:
                raise ValueError("请确认条件表中的来源或处理条件")
        elif self.condition_entity or self.condition_batch:
            raise ValueError("请指定条件表")
        if self.mode == "source" and (not self.pair or not self.group or self.baseline):
            raise ValueError("同来源不同实物须指定来源和处理条件，基线按时点查找")
        if self.control and not (self.pair and self.group):
            raise ValueError("与对照组配对须指定来源和处理条件")
        columns = {name.lower() for name in [*readings, *conditions]}
        if not self.unit_column and columns & {"单位", "读数单位", "unit"}:
            raise ValueError("表中有单位列，请指定后核对读数单位")
        if not self.method and columns & {"方法", "检测方法", "测量方法", "method"}:
            raise ValueError("表中有方法列，请指定后核对可比较的方法")
        if self.method and self.method_value.lower() in UNKNOWN:
            raise ValueError("请确认可比较的方法")
        times = [self.target_time, *self.additional_times]
        if len(set(times)) != len(times) or (self.additional_times and not self.time) or (
                self.base_time and self.base_time in times):
            raise ValueError("请选择不同的基线和目标时点")
        read_roles = [self.entity, self.value, self.batch, self.baseline]
        join_roles = [self.condition_entity, self.condition_batch]
        assignment = join_roles if conditions else read_roles
        assignment.append(self.group)
        # Explicitly pairing on the specimen itself is valid for repeated measures.
        if self.mode != "entity" or self.pair != assignment[0]:
            assignment.append(self.pair)
        for name in [self.time, self.method, self.unit_column, self.quality]:
            (read_roles if name in readings else join_roles).append(name)
        for roles, columns in [(read_roles, readings), (join_roles, conditions)]:
            names = [name for name in roles if name]
            if any(name not in columns for name in names):
                raise ValueError("列名与表用途不符，请核对来源、条件和读数列")
            if len(names) != len(set(names)):
                raise ValueError("同一张表内的列角色不能重复")
        # Apply the same unit, method, operation and time validation as single-table mappings.
        plain = self.model_copy(update={"pair": "", "group": "", "control": ""})
        plain.validate_columns([*readings, *conditions])


def table_rows(tables):
    for table in tables:
        field = table["field"]
        ref = {k: table[k] for k in ("record_id", "version", "title", "field_index")}
        for index, row in enumerate(field.get("value", [])):
            values = {k: val.strip() for k, val in zip(field["columns"], row)}
            yield values, dict(**ref, label=field["label"], row=index)


def join_rows(readings, conditions, spec):
    """Resolve a condition key only if it points to a single physical specimen."""
    lookup = defaultdict(list)
    for row, ref in table_rows(conditions):
        lookup[row.get(spec.condition_batch, ""), row[spec.condition_entity]].append((row, ref))
    for row, ref in table_rows(readings):
        batch, entity = row.get(spec.batch, ""), row[spec.entity]
        matches = lookup[batch, entity]
        failure = ""
        if spec.condition_entity and len(matches) != 1:
            failure = "条件表重复编号，请核对轮次或批次" if matches else "缺少对应条件"
        if entity.lower() in UNKNOWN or (spec.batch and batch.lower() in UNKNOWN):
            failure = "缺少实物编号或轮次"
        condition = matches[0][0] if matches else {}
        assignment = condition if spec.condition_entity else row
        point = row.get(spec.time, condition.get(spec.time, ""))
        key = assignment.get(spec.pair, "") if spec.pair else entity
        if (key.lower() in UNKNOWN or (spec.time and point.lower() in UNKNOWN)) and not failure:
            failure = "缺少来源或时点"
        groups = {data[spec.group] for data, _ in matches} if spec.group and matches else {
            assignment.get(spec.group, "") if spec.group else "全部样本"}
        for group in sorted(groups):
            cells = []

            def add(data, origin, name, role):
                if name:
                    cells.append(dict(**origin, entity=entity, column=name, value=data[name], role=role,
                                      group=group, batch=batch, point=point))

            add(row, ref, spec.value, "基线" if spec.base_time and point == spec.base_time else "目标")
            add(row, ref, spec.baseline, "基线")
            add(row, ref, spec.entity, "实物")
            add(row, ref, spec.batch, "轮次")
            for name, role in [(spec.time, "时点"), (spec.unit_column, "单位"),
                               (spec.method, "方法"), (spec.quality, "质量")]:
                if name in row:
                    add(row, ref, name, role)
                for data, origin in matches:
                    if name in data:
                        add(data, origin, name, role)
                        if name in row and row[name] != data[name]:
                            failure = failure or f"条件表与读数表的{role}不一致"
            for data, origin in matches if spec.condition_entity else [(row, ref)]:
                add(data, origin, spec.condition_entity, "关联实物")
                add(data, origin, spec.condition_batch, "关联轮次")
                add(data, origin, spec.pair, "来源")
                add(data, origin, spec.group, "处理条件")
            if group.lower() in UNKNOWN:
                failure = failure or "缺少处理条件"
            yield batch, entity, group or "归属待核对", key, point, {**condition, **row}, cells, failure


def read_values(row, spec):
    if spec.method and row[spec.method] != spec.method_value:
        raise ValueError("方法不同或未注明")
    if spec.unit_column and row[spec.unit_column] != spec.unit:
        raise ValueError("单位不同或未注明")
    if spec.quality and row[spec.quality].lower() not in {"有效", "正常", "合格", "通过", "ok", "valid"}:
        raise ValueError("质量状态为" + (row[spec.quality] or "未知"))
    return number(row[spec.value]), number(row[spec.baseline]) if spec.baseline else None


def sample_name(batch, key):
    return f"{batch} / {key}" if batch else key


def compute_time(rows, spec, target):
    """Reduce technical repeats within a specimen, then pair independent sources."""
    observations = defaultdict(list)
    assignments = defaultdict(dict)
    excluded = defaultdict(list)
    valid = defaultdict(dict)

    def reject(group, name, cells, reason):
        excluded[group].append(dict(group=group, category="待核对", reason=f"{name} · {reason}",
                                    rows=sorted({c["row"] for c in cells}), cells=cells))

    for batch, entity, group, key, point, row, cells, failure in rows:
        if spec.time and point and point != target and point != spec.base_time:
            continue
        try:
            if failure:
                raise ValueError(failure)
            value, base = read_values(row, spec)
        except ValueError as exc:
            reject(group, sample_name(batch, entity) + (f"（{key}）" if key and entity != key else ""), cells, str(exc))
            continue
        if not (spec.mode == "entity" and spec.pair == spec.entity and not spec.condition_entity):
            assignments[batch, entity][group, key] = cells
        observations[group, batch, key].append((entity, point, value, base, cells))

    for (group, batch, key), entries in sorted(observations.items()):
        cells = [cell for e in entries for cell in e[4]]
        name = sample_name(batch, key)
        targets = [e for e in entries if e[1] == target]
        bases = [e for e in entries if spec.base_time and e[1] == spec.base_time]
        physical = {e[0] for e in entries}
        conflicts = [cell for entity in sorted(physical) for other, evidence in assignments[batch, entity].items()
                     if other != (group, key) for cell in evidence]
        if conflicts:
            reject(group, name, cells + conflicts, "同一实物对应多条来源或处理条件，请核对轮次")
            continue
        if len({e[0] for e in targets}) > 1 or len({e[0] for e in bases}) > 1:
            reject(group, name, cells, "同一来源、条件和时点存在重复配对键，多个实物不能当作技术重复")
            continue
        if not targets or (spec.base_time and not bases):
            reject(group, name, cells, "缺少目标读数" if not targets else "缺少基线")
            continue
        if bases and ((len(physical) == 1) != (spec.mode == "entity")):
            reject(group, name, cells, "基线和目标的实物编号与已确认的配对方式不符")
            continue
        raw = mean([e[2] for e in targets])
        baseline = mean([e[2] for e in bases]) if bases else (
            mean([e[3] for e in targets]) if spec.baseline else None)
        try:
            value = metric(spec.operation, raw, baseline)
        except ValueError as exc:
            reject(group, name, cells, str(exc))
            continue
        valid[group][batch, key] = dict(entity=targets[0][0], key=name, batch=batch, source=key,
                                        value=value, cells=cells, target=float(raw),
                                        baseline=float(baseline) if baseline is not None else None)

    formula, unit = metric_info(spec.operation, spec.unit)

    def summary(group, items, skipped, control=""):
        avg = mean([item["value"] for item in items]) if items else None
        value = float(avg) if avg is not None else None
        threshold = None if control else spec.threshold
        problems = list(dict.fromkeys(e["reason"] for e in skipped))
        if not items:
            problems.append("没有完整配对" if control else "没有可用读数")
        passed = None
        if not problems and threshold is not None:
            passed = meets_threshold({"value": avg}, threshold, spec.direction)
        name = f"{group} − {control}" if control else group
        expression = f"独立来源均值（{formula}）"
        if control:
            expression = f"同源配对差值的均值（{group} − {control}，各组先算{formula}）"
        samples = [dict(item, value=float(item["value"]), opposite=bool(control and item["value"] * avg < 0),
                        rows=sorted({c["row"] for c in item["cells"]})) for item in items]
        return dict(group=name, source_group=group, control=control, operation=spec.operation,
                    base_time=spec.base_time, target_time=target, method_value=spec.method_value,
                    unit="百分点" if control and unit in {"%", "％"} else unit, n=len(items), formula=expression,
                    direction=spec.direction, threshold=threshold, passed=passed, value=value,
                    exact=str(avg) if avg is not None else None, samples=samples,
                    rows=sorted({i for item in samples for i in item["rows"]}), excluded=skipped,
                    issues=problems, status="incomplete" if problems else "ok", conflicts=[])

    groups = sorted(set(valid) | set(excluded))
    results = [summary(g, list(valid[g].values()), excluded[g]) for g in groups]
    if spec.control:
        for group in groups:
            if group == spec.control or group == "归属待核对":
                continue
            treatment, control = valid[group], valid[spec.control]
            differences, skipped = [], excluded[group] + excluded[spec.control]
            for key in sorted(treatment.keys() | control.keys()):
                a, b = treatment.get(key), control.get(key)
                if not a or not b:
                    reject_group = spec.control if a else group
                    item = a or b
                    skipped.append(dict(group=reject_group, category="未配对", reason=item["key"] + " 缺少" +
                                        reject_group + "的有效配对", cells=item["cells"],
                                        rows=sorted({c["row"] for c in item["cells"]})))
                    continue
                differences.append(dict(entity=a["key"], key=a["key"], batch=a["batch"], source=a["source"],
                                        value=a["value"] - b["value"], cells=a["cells"] + b["cells"],
                                        treatment_value=float(a["value"]), control_value=float(b["value"])))
            results.append(summary(group, differences, skipped, spec.control))
    return results or [summary("待核对", [], [])]


def compute_joint(readings, conditions, spec):
    rows = list(join_rows(readings, conditions, spec))
    results = [result for point in [spec.target_time, *spec.additional_times]
               for result in compute_time(rows, spec, point)]
    if spec.additional_times:
        cohorts = defaultdict(dict)
        for result in results:
            cohorts[result["group"]][result["target_time"]] = sorted(s["key"] for s in result["samples"])
        for result in results:
            sets = cohorts[result["group"]]
            result["cohorts"] = {point: sets.get(point, []) for point in [spec.target_time, *spec.additional_times]}
            if len({tuple(names) for names in result["cohorts"].values()}) > 1:
                result["issues"].append("各时点有效样本名单不同，不能作为同一批样本的趋势")
                result.update(status="incomplete", passed=None)
    return results
