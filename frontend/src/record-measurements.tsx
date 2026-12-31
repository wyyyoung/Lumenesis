import { useState } from "react";
import type { LabField } from "./api";
import { LabFields } from "./lab-fields";

const colors = [
  "#484bd2",
  "#098679",
  "#ca3987",
  "#c5731d",
  "#006eae",
  "#823d9b",
];
function Series({ field }: { field: LabField }) {
  const [column, select] = useState<number>();
  const names = field.columns!;
  const rows = field.value as string[][];
  const numeric = names
    .map((_, i) => i)
    .filter((i) =>
      rows.every((row) => row[i].trim() && Number.isFinite(Number(row[i]))),
    );
  const time = numeric.find((i) => /^(时间|时刻|time\b)/i.test(names[i]));
  if (time === undefined || rows.length < 2) return null;
  const metrics = numeric.filter((i) => i > time);
  const metric = column ?? metrics[0];
  if (metric === undefined) return null;
  const series = new Map<string, number[][]>();
  for (const row of rows) {
    const group = row.slice(0, time).join(" · ");
    if (!series.has(group)) series.set(group, []);
    const values = series.get(group)!;
    const t = Number(row[time]);
    if (values.length && values[values.length - 1][0] >= t) return null;
    values.push([t, Number(row[metric])]);
  }
  if (
    series.size > colors.length ||
    ![...series.values()].some((points) => points.length > 1)
  )
    return null;
  const x = rows.map((row) => Number(row[time]));
  const y = rows.map((row) => Number(row[metric]));
  const low = Math.min(...y);
  const high = Math.max(...y);
  const start = Math.min(...x);
  const end = Math.max(...x);
  const px = (v: number) => 64 + (492 * (v - start)) / (end - start);
  const py = (v: number) =>
    low === high ? 89 : 150 - (122 * (v - low)) / (high - low);
  const ticks = [...new Set(x)].sort((a, b) => a - b);
  const groups = [...series.keys()];
  return (
    <div className="reading-plot">
      <div className="reading-caption">
        <select
          aria-label="纵轴指标"
          value={metric}
          onChange={(e) => select(Number(e.target.value))}
        >
          {metrics.map((i) => (
            <option key={i} value={i}>
              {names[i]}
            </option>
          ))}
        </select>
        {groups.map(
          (group, i) =>
            group && (
              <span key={group} style={{ color: colors[i] }}>
                ● {group}
              </span>
            ),
        )}
      </div>
      <svg
        role="img"
        aria-label={names[metric] + " 随 " + names[time] + " 变化"}
        viewBox="0 0 580 190"
      >
        {[...new Set([high, (low + high) / 2, low])].map((t) => (
          <g key={t}>
            <path d={"M64 " + py(t) + "h492"} stroke="#d9e1f4" />
            <text x={53} y={py(t) + 5} textAnchor="end">
              {Number(t.toPrecision(4))}
            </text>
          </g>
        ))}
        {(ticks.length <= 8 ? ticks : [start, end]).map((t) => (
          <text key={t} x={px(t)} y={175} textAnchor="middle">
            {t}
          </text>
        ))}
        {groups.map((group, i) => (
          <g key={group}>
            <polyline
              points={series
                .get(group)!
                .map(([t, v]) => px(t) + "," + py(v))
                .join(" ")}
              stroke={colors[i]}
              strokeWidth={2.4}
              fill="none"
            />
            {series.get(group)!.map(([t, v]) => (
              <circle
                key={t}
                cx={px(t)}
                cy={py(v)}
                r={3.8}
                fill={colors[i]}
                stroke="white"
              >
                <title>
                  {group} · {names[time]} {t} · {names[metric]} {v}
                </title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      <div className="reading-axis">{names[time]}</div>
    </div>
  );
}

export function RecordMeasurements({ fields }: { fields: LabField[] }) {
  const tables = fields?.filter(
    (f) =>
      f.type === "table" &&
      Array.isArray(f.value) &&
      f.value.flat().some((v) => v.trim()),
  );
  if (!tables?.length) return null;
  return (
    <div className="reading-data">
      <Series field={tables[0]} />
      <details>
        <summary>
          查看本步数据 ·{" "}
          {tables
            .map(
              (f) => f.label + " (" + (f.value as string[][]).length + " 行)",
            )
            .join("、")}
        </summary>
        <LabFields fields={tables} />
      </details>
    </div>
  );
}
