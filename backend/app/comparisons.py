"""Rank confirmed, paired observations without looking at effect size."""
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP, localcontext

from .calculations import joint_results
from .joint_math import UNKNOWN


def display(value):
    with localcontext() as context:
        context.prec = 320
        rounded = Decimal(str(value)).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
    return format(rounded, "f").rstrip("0").rstrip(".") if rounded else "0"


def conditions(calc, records):
    spec = calc["mapping"]
    fixed = [name for name in (spec.get("batch"), spec.get("pair"), spec.get("unit"),
                               spec.get("method_value"), spec.get("target_time")) if name]
    varying = []
    # Only describe additional columns shared by every matched pair. Never choose
    # an implicit tolerance, or use unmatched raw measurements as covariates.
    if calc["control"] and calc["samples"]:
        observed = defaultdict(list)
        mapped = {v for v in spec.values() if isinstance(v, str)}
        for sample in calc["samples"]:
            by_column = defaultdict(set)
            for cell in sample["cells"]:
                if cell["role"] != "处理条件":
                    continue
                table = records[cell["record_id"]]["fields"][cell["field_index"]]
                for key, value in zip(table["columns"], table["value"][cell["row"]]):
                    if key not in mapped and key not in {spec.get("entity"), spec.get("value")}:
                        by_column[key].add(value.strip())
            for key, values in by_column.items():
                observed[key].append(len(values) == 1 and not any(v.lower() in UNKNOWN for v in values))
        for key, checks in observed.items():
            (fixed if len(checks) == calc["n"] and all(checks) else varying).append(key)
    return fixed, varying


def comparisons(db, job, frozen, records, context):
    results = joint_results(db, job.project_id, versions=frozen["versions"], as_of=frozen["at"])
    involved = {r["mapping_id"] for r in results if job.record_id in r["versions"]}
    if not involved:
        return []
    project = frozen["project"]
    original = " ".join([project["criteria"], project["goal"], project["focus"],
                         *(p["question"] + " " + p["metric"] + " " + p["fixed"] + " " +
                           " ".join(g["name"] for g in p["groups"]) for p in context["plans"]),
                         *(records[k]["next_steps"] for k in records[job.record_id].get("predecessor_ids", [])
                           if k in records)])
    # Try other measured groups as exploratory controls within the same confirmed
    # mapping, method, time and source set. Do not change the saved comparison.
    focus = defaultdict(set)
    available = {}
    for calc in results:
        if not calc["control"] and calc["status"] == "ok":
            available[calc["mapping_id"], calc["target_time"], calc["group"]] = {
                (s["batch"], s["source"]) for s in calc["samples"]}
    alternatives = set()
    for calc in results:
        if calc["mapping_id"] not in involved or not calc["control"]:
            continue
        if calc["source_group"] in original or job.record_id in calc["versions"]:
            focus[calc["mapping_id"]].add(calc["source_group"])
        if (calc["mapping_id"], calc["target_time"], calc["source_group"]) in available:
            alternatives.add((calc["mapping_id"], calc["source_group"]))
    for mapping_id, control in sorted(alternatives):
        targets = focus[mapping_id] - {control}
        if not any(group in targets and mid == mapping_id and keys == available.get((mid, point, control))
                   for (mid, point, group), keys in available.items()):
            continue
        extra = joint_results(db, job.project_id, versions=frozen["versions"], as_of=frozen["at"],
                              mapping_id=mapping_id, alternative_control=control)
        results.extend(r for r in extra if r["status"] == "ok" and r["source_group"] in targets
                       and job.record_id in r["versions"])
    ranked = []
    for calc in results:
        if calc["mapping_id"] not in involved or not calc["versions"].keys() <= records.keys():
            continue
        current = job.record_id in calc["versions"]
        if not current and (not calc["control"] or calc["status"] != "ok"):
            continue
        fixed, varying = conditions(calc, records)
        group, spec = calc["source_group"], calc["mapping"]
        matched = [k for k in fixed if k in original]
        # A usable alternative with more fixed factors outranks a larger numerical difference.
        rank = (current, calc["status"] == "ok", bool(calc["control"]), group in original,
                len(matched), -len(varying), len(fixed), calc["n"], not calc["alternative_control"])
        fields = ("id", "mapping_id", "mapping_version", "joint", "record_id", "version", "versions",
                  "label", "group", "source_group", "control", "unit", "n", "status", "threshold", "passed",
                  "direction", "formula", "operation", "method_value", "target_time", "base_time",
                  "alternative_control", "original_control")
        compact = {k: calc[k] for k in fields}
        value = display(calc["value"]) if calc["value"] is not None else ""
        statement = (f'{calc["group"]} = {value} {calc["unit"]}（n={calc["n"]}）'
                     if calc["status"] == "ok" else f'{calc["group"]} · 待核对')
        contribution = sorted({cell["role"] for item in calc["samples"] + calc["excluded"]
                               for cell in item["cells"] if cell["record_id"] == job.record_id})
        contrary = [{"key": sample["key"], "value": float(display(sample["value"]))}
                    for sample in calc["samples"] if sample.get("opposite")]
        compact.update(value=float(value) if value else None, statement=statement, fixed=fixed, varying=varying,
                       contribution=contribution, issues=calc["issues"][:5], metric=spec["value"],
                       opposite=contrary[:5], opposite_count=len(contrary),
                       original_group=group in original, matched_conditions=matched)
        ranked.append((rank, compact))
    return [item for _, item in sorted(ranked, key=lambda pair: pair[0], reverse=True)[:24]]


def current_calculations(db, project_id, citations, cache=None):
    cache = {} if cache is None else cache
    for calc in citations:
        if not calc or not calc.get("joint"):
            continue
        key = calc["mapping_id"], calc.get("alternative_control", "")
        if key not in cache:
            cache[key] = {c["id"] for c in joint_results(db, project_id, mapping_id=key[0], alternative_control=key[1])}
        if calc["id"] not in cache[key]:
            return False
    return True
