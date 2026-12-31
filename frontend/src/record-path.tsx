import { ArrowUpRight, GitBranch } from "lucide-react";
import { Link } from "react-router-dom";
import { RecordMeasurements } from "./record-measurements";
import type { ScoredRecord } from "./insights-api";

type Step = {
  record: ScoredRecord;
  number: string;
  parents: Step[];
  children: Step[];
};

function walk(start: Step | undefined, direction: "parents" | "children") {
  const found = new Set(start?.[direction]);
  for (const step of found) {
    for (const next of step[direction]) found.add(next);
  }
  return found;
}

// Only explicit links establish a dependency. A date is never a substitute
// for an absent parent, including for isolated records in a linked project.
export function recordPath(records: ScoredRecord[], selectedId?: string) {
  const steps: Step[] = records.map((record, i) => ({
    record,
    number: String(i + 1).padStart(2, "0"),
    parents: [],
    children: [],
  }));
  const byId = new Map(steps.map((step) => [step.record.record_id, step]));
  const linked = records.some((record) => record.predecessor_ids?.length);
  for (const step of steps) {
    for (const id of new Set(step.record.predecessor_ids)) {
      const parent = byId.get(id);
      if (parent && parent !== step) {
        step.parents.push(parent);
        parent.children.push(step);
      }
    }
  }
  const active = byId.get(selectedId ?? "");
  const upstream = walk(active, "parents");
  const downstream = walk(active, "children");
  return { steps, byId, linked, active, upstream, downstream };
}
type RecordPath = ReturnType<typeof recordPath>;

// A merge follows its latest parent. Fold whole levels together, preserving
// separate lanes for sibling branches, including at the turn between rows.
export function pathLayout(path: RecordPath, span: number, cross: number) {
  const levels: Step[][] = [];
  const maxLanes = Math.max(3, Math.floor(cross / 44));
  const pending = new Map(
    path.steps.map((step) => [step, step.parents.length]),
  );
  let level = path.steps.filter(
    (step) => !step.parents.length && step.children.length,
  );
  while (level.length) {
    for (let i = 0; i < level.length; i += maxLanes)
      levels.push(level.slice(i, i + maxLanes));
    const next: Step[] = [];
    for (const step of level) {
      pending.delete(step);
      for (const child of step.children) {
        const count = pending.get(child)! - 1;
        pending.set(child, count);
        if (!count) next.push(child);
      }
    }
    level = next;
  }
  for (const step of pending.keys()) levels.push([step]);
  const rows = Math.ceil(levels.length / Math.max(4, Math.floor(span / 53)));
  const columns = Math.ceil(levels.length / rows);
  const lanes = Array.from({ length: rows }, (_, row) =>
    Math.max(
      ...levels.slice(row * columns, (row + 1) * columns).map((l) => l.length),
    ),
  );
  const height = lanes.reduce((a, b) => a + b, 0);
  const positions = new Map<
    string,
    { u: number; v: number; z: number; row: number; depth: number }
  >();
  let offset = 0;
  levels.forEach((siblings, depth) => {
    const row = Math.floor(depth / columns);
    const u =
      columns === 1
        ? 0
        : ((depth % columns) / (columns - 1) - 0.5) * (row % 2 ? -0.84 : 0.84);
    siblings.forEach((step, lane) => {
      const v =
        -0.325 +
        (0.74 * (offset + (lanes[row] - siblings.length) / 2 + lane + 0.5)) /
          height;
      // Concave in depth so a turn towards the selected tangent brings it forward.
      const z = -0.35 * (u ** 2 + (((v + 0.03) * cross) / span) ** 2);
      positions.set(step.record.record_id, { u, v, z, row, depth });
    });
    if ((depth + 1) % columns === 0) offset += lanes[row];
  });
  return positions;
}

export function RecordPathBrowser({
  path,
  choose,
}: {
  path: RecordPath;
  choose: (id: string) => void;
}) {
  const { active, steps, linked, upstream, downstream } = path;
  if (
    !active ||
    (!linked && steps.length <= 3 && !active.record.fields?.length)
  )
    return null;
  const { record, parents, children } = active;
  const synthetic = steps.every((step) =>
    step.record.title.endsWith("（合成）"),
  );
  function neighbors(label: string, entries: Step[]) {
    return (
      entries.length > 0 && (
        <span>
          {label}
          {entries.map((step) => (
            <button
              key={step.number}
              title={step.record.title}
              onClick={() => choose(step.record.record_id)}
            >
              {step.number}
            </button>
          ))}
        </span>
      )
    );
  }
  return (
    <section className="tg-path" aria-label="完整实验路径">
      <div className="tg-path-head">
        <h3>
          <GitBranch size={17} />
          完整实验路径
        </h3>
        <span>
          {steps.length} 条{synthetic ? "合成" : ""}记录 ·{" "}
          {linked ? "按记录中的前序关系连线" : "按实验日期排列，同日并列"}
        </span>
      </div>
      <div className="tg-steps">
        {steps.map((step) => {
          const { title, record_id } = step.record;
          const tone = /复测|异常|超限|重测/.test(title)
            ? "tg-review"
            : /最终判断|结论|归档/.test(title)
              ? "tg-conclusion"
              : "";
          return (
            <button
              type="button"
              key={record_id}
              className={tone}
              data-branch={
                upstream.has(step)
                  ? "up"
                  : downstream.has(step)
                    ? "down"
                    : undefined
              }
              aria-label={`聚焦第 ${step.number} 条记录 · ${title}`}
              aria-pressed={step === active}
              onClick={() => choose(record_id)}
            >
              <b>{step.number}</b>
              <span>{synthetic ? title.replace(/（合成）$/, "") : title}</span>
            </button>
          );
        })}
      </div>
      <div className="tg-path-detail" aria-live="polite">
        <div className="tg-path-head">
          <Link to={"/records/" + record.record_id}>
            {record.title} <ArrowUpRight size={15} />
          </Link>
          {linked && (
            <div className="tg-neighbors">
              {!parents.length && !children.length && "独立记录"}
              {neighbors("前序", parents)}
              {neighbors("后续", children)}
            </div>
          )}
        </div>
        {parents.map(({ record: before, number }) => {
          const plan = before.next_steps || before.excerpts?.next_steps;
          return (
            plan && (
              <p key={number}>
                <b>{number} 的下一步</b>
                {plan}
              </p>
            )
          );
        })}
        <p>
          <b>本步结果</b>
          {record.results || record.excerpts?.results || "尚未填写结果与观察"}
        </p>
        {record.thoughts && (
          <p>
            <b>本步判断</b>
            {record.thoughts}
          </p>
        )}
      </div>
      <RecordMeasurements key={record.record_id} fields={record.fields} />
    </section>
  );
}
