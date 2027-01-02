import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { Link } from "react-router-dom";
import { Modal, Select } from "antd";
import {
  ChevronLeft,
  ChevronRight,
  Focus,
  Orbit,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  Search,
} from "lucide-react";
import type { Project } from "./api";
import type { ScoredRecord } from "./insights-api";
import type { Paper, RecordEvidence } from "./literature-api";
import { Citations } from "./literature";
import { sections } from "./record-content";
import { recordPath, RecordPathBrowser } from "./record-path";
import "./thought-graph.css";

type Props = {
  project: Project;
  items: ScoredRecord[];
  papers: Paper[];
  evidence: RecordEvidence[];
  onPaper: (id: string) => void;
  selectedId: string | undefined;
  onSelect: (id: string) => void;
};
type Point = { x: number; y: number };
type Dot = Point & {
  key: string;
  depth: number;
  radius: number;
  label: string;
  type: "project" | "record" | "paper" | "evidence";
  score?: number;
  date?: string;
  limit?: number;
  caption?: string;
};
const home = { yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0, rise: 0 };
const clampZoom = (zoom: number) => Math.max(0.55, Math.min(zoom, 2.8));

// Each chronological position has its own camera bearing and height.
function orbit(index: number, count: number) {
  const step = index - (count - 1) / 2;
  return { yaw: step * 0.98, rise: (step * 0.54) / Math.max(6, count - 1) };
}

const circle = 2 * Math.PI;
function planet(index: number, count: number) {
  const rings = Math.ceil(count / 12);
  const perRing = Math.ceil(count / rings);
  const ring = Math.floor(index / perRing);
  const n = Math.min(perRing, count - ring * perRing);
  return {
    angle: (circle * ((index % perRing) + 0.5 * ring)) / n,
    spacing: circle / n,
    orbit: rings === 1 ? 0.296 : 0.2 + (0.125 * ring) / (rings - 1),
  };
}

function line(points: Point[]) {
  return (
    "M" + points.map(({ x, y }) => x.toFixed(1) + " " + y.toFixed(1)).join("L")
  );
}

function curve(a: Dot, b: Dot, bend: number) {
  const cx = (a.x + b.x) / 2 + (b.y - a.y) * bend;
  const cy = (a.y + b.y) / 2 - (b.x - a.x) * bend;
  const distance = Math.hypot(b.x - cx, b.y - cy);
  const gap = b.radius + 3;
  if (distance < gap) return "";
  const t = gap / distance;
  return `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x + t * (cx - b.x)} ${b.y + t * (cy - b.y)}`;
}

// Place labels in priority order. Hide only text that cannot fit, never its point.
function labels(
  dots: Dot[],
  w: number,
  h: number,
  vertical: boolean,
  numbered: boolean,
) {
  const boxes = dots.map(({ x, y, radius: r }) => ({
    x: x - r,
    y: y - r,
    width: 2 * r,
    height: 2 * r,
  }));
  function place(dot: Dot, width: number) {
    const { x, y } = dot;
    if (x < 0 || x > w || y < 0 || y > h) return;
    const gap = Math.max(16, dot.radius + 7);
    const below = [x - width / 2, y + gap];
    const above = [x - width / 2, y - gap - 20];
    const side = dot === dots[0] ? gap + dot.radius * 0.7 : gap;
    const right = [x + side, y - 10];
    const leftSide = [x - width - side, y - 10];
    const positions =
      vertical && dot.type === "record"
        ? numbered
          ? [right, leftSide]
          : [right, leftSide, below, above]
        : !vertical &&
            (dot.type === "paper" ||
              (dot.type === "project" && !numbered) ||
              (numbered && dot.type === "record" && y < h / 2))
          ? [above, below, right, leftSide]
          : [below, above, right, leftSide];
    for (const [left, top] of positions) {
      const l = Math.max(3, Math.min(w - width - 3, left));
      if (
        top < 0 ||
        top > h - 20 ||
        boxes.some(
          (b) =>
            l < b.x + b.width + 2 &&
            l + width + 2 > b.x &&
            top < b.y + b.height + 2 &&
            top + 22 > b.y,
        )
      )
        continue;
      boxes.push({ x: l, y: top, width, height: 20 });
      return { left: l - x + 16, top: top - y + 16, width };
    }
  }
  return dots.map((dot) => {
    if (numbered && dot.type === "record") {
      if (!dot.caption) return;
      return place(
        dot,
        Math.min(
          dot.caption.length * (/^[\w-]+$/.test(dot.caption) ? 8 : 14) + 12,
          vertical ? 118 : Math.min(w * 0.23, 275),
        ),
      );
    }
    if (numbered && dot.type === "paper") return;
    if (numbered && dot.type === "project" && dot.caption)
      return place(dot, 50);
    if (dot.type === "evidence") return place(dot, dot.label.length * 14 + 4);
    const full = Math.min(
      dot.limit ?? 155,
      dot.label.length * 15 + (dot.score == null ? 6 : 52),
    );
    return (
      place(dot, full) ??
      place(dot, dot.score == null ? Math.min(64, w * 0.17) : 44)
    );
  });
}

const sky = (
  <svg
    className="tg-sky"
    aria-hidden="true"
    viewBox="0 0 700 430"
    preserveAspectRatio="none"
  >
    {Array.from({ length: 460 }, (_, i) => (
      <circle
        key={i}
        cx={Math.abs(Math.sin(i * 54.7) * 13473) % 700}
        cy={Math.abs(Math.cos(i * 17.2) * 9325) % 430}
        r={i % 23 ? 0.38 + (i % 5) * 0.11 : 1.25}
        opacity={0.14 + (i % 7) * 0.07}
      />
    ))}
    <g fill="none" stroke="#c0dcff" opacity=".55" strokeWidth=".7">
      <path d="M80 116h8m-4-4v8M588 344h7m-3.5-3.5v7M434 63h5m-2.5-2.5v5" />
    </g>
  </svg>
);

export function ThoughtGraph({
  project,
  items,
  papers = [],
  evidence = [],
  selectedId,
  onSelect,
  onPaper,
}: Props) {
  const uid = useId();
  const stage = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const frame = useRef(0);
  const records = useMemo(
    () =>
      [...items].sort(
        (a, b) =>
          a.experiment_date.localeCompare(b.experiment_date) ||
          a.title.localeCompare(b.title, "zh-CN", { numeric: true }),
      ),
    [items],
  );
  const options = useMemo(
    () =>
      records.map((record) => ({
        value: record.record_id,
        label: record.title + " · " + record.experiment_date,
      })),
    [records],
  );
  const active =
    items.find((item) => item.record_id === selectedId) ?? items[0];
  const index = records.indexOf(active);
  const path = useMemo(
    () => recordPath(records, active?.record_id),
    [records, active?.record_id],
  );
  const [size, setSize] = useState({ w: 680, h: 340 });
  const { w, h } = size;
  const vertical = w < 520 || h > w;
  const span = Math.max(1, vertical ? h : w);
  const cross = vertical ? w : h;
  const [overview, setOverview] = useState(false);
  const focused = !!active && !overview;
  const local = focused && !path.linked;
  const face = orbit(index, records.length);
  const target = local
    ? { ...home, ...face }
    : {
        ...home,
        yaw: focused ? planet(index, records.length).angle - 0.7 : -0.2,
        pitch: -Math.asin(Math.min(0.83, (0.75 * cross) / span)),
      };
  const [view, setView] = useState(target);
  const [open, setOpen] = useState<string>();
  const [highlight, setHighlight] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const expandLabel = expanded ? "退出全屏" : "全屏查看";
  const fan = (from: Dot, to: Dot) =>
    curve(from, to, 0.18 * Math.sign(vertical ? to.y - from.y : from.x - to.x));
  function stopTurn() {
    cancelAnimationFrame(frame.current);
  }
  function turn(to: typeof home) {
    stopTurn();
    if (view === to) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setView(to);
      return;
    }
    const delta = to.yaw - view.yaw;
    const arc = Math.atan2(Math.sin(delta), Math.cos(delta));
    const start = performance.now();
    function tick(now: number) {
      const t = Math.min(1, Math.max(0, (now - start) / 560));
      if (t === 1) return setView(to);
      const ease = t * t * (3 - 2 * t);
      const mix = (a: number, b: number) => a + (b - a) * ease;
      setView({
        yaw: view.yaw + arc * ease,
        rise: mix(view.rise, to.rise),
        pitch: mix(view.pitch, to.pitch),
        zoom:
          mix(view.zoom, to.zoom) -
          0.08 * Math.sin(t * Math.PI) * Math.min(1, Math.abs(arc)),
        x: mix(view.x, to.x),
        y: mix(view.y, to.y),
      });
      frame.current = requestAnimationFrame(tick);
    }
    frame.current = requestAnimationFrame(tick);
  }
  function choose(id: string) {
    setOverview(false);
    setHighlight(undefined);
    if (focused && active.record_id === id) turn(target);
    else onSelect(id);
  }

  function zoom(by: number) {
    stopTurn();
    setView((v) => ({ ...v, zoom: clampZoom(v.zoom * by) }));
  }
  useEffect(() => {
    const node = stage.current!;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(Math.exp(-e.deltaY * 0.0015));
    };
    observer.observe(node);
    node.addEventListener("wheel", wheel, { passive: false });
    return () => {
      pointers.current.clear();
      observer.disconnect();
      node.removeEventListener("wheel", wheel);
    };
  }, [expanded]);
  useEffect(() => {
    setOverview(false);
    setHighlight(undefined);
    setOpen(undefined);
  }, [project.id, active?.record_id]);
  useEffect(() => {
    turn(target);
    return stopTurn;
  }, [
    active?.record_id,
    focused,
    target.yaw,
    target.rise,
    target.pitch,
    target.zoom,
  ]);

  function move(e: PointerEvent<HTMLDivElement>) {
    const held = pointers.current;
    const prev = held.get(e.pointerId);
    if (!prev) return;
    stopTurn();
    const x = e.clientX,
      y = e.clientY;
    held.set(e.pointerId, { x, y });
    const dx = x - prev.x,
      dy = y - prev.y;
    const other = [...held.values()].find((p) => p !== held.get(e.pointerId));
    if (other || e.shiftKey) {
      const by = other
        ? Math.hypot(x - other.x, y - other.y) /
          Math.max(1, Math.hypot(prev.x - other.x, prev.y - other.y))
        : 1;
      const k = other ? 0.5 : 1;
      setView((v) => ({
        ...v,
        x: v.x + dx * k,
        y: v.y + dy * k,
        zoom: clampZoom(v.zoom * by),
      }));
    } else {
      setView((v) => ({
        ...v,
        yaw: v.yaw - (vertical ? dy : dx) * 0.009,
        pitch: v.pitch - (vertical ? dx : dy) * 0.009,
      }));
    }
  }

  // Project every body and track through the same camera. Roll the orbital
  // plane and raise its centre to make room for the enlarged near side.
  function point(u: number, v: number, z: number) {
    const { yaw, pitch } = view;
    const x = span * (u * Math.cos(yaw) - z * Math.sin(yaw));
    const y = (v - view.rise) * cross;
    const rz = span * (u * Math.sin(yaw) + z * Math.cos(yaw));
    const ry = y * Math.cos(pitch) - rz * Math.sin(pitch);
    const depth = y * Math.sin(pitch) + rz * Math.cos(pitch);
    const scale = view.zoom / (1 - depth / ((local ? 1.45 : 1.8) * span));
    const roll = local ? 0 : (-0.29 * cross) / span;
    const sx = (x * Math.cos(roll) - ry * Math.sin(roll)) * scale;
    const sy =
      (ry * Math.cos(roll) + x * Math.sin(roll)) * scale -
      (local ? 0 : cross * 0.06);
    return {
      x: w / 2 + view.x + (vertical ? sy : sx),
      y: h / 2 + view.y + (vertical ? sx : sy),
      depth,
    };
  }
  function position(angle: number, orbit: number) {
    return point(orbit * Math.sin(angle), 0, orbit * Math.cos(angle));
  }
  const originals = (
    active
      ? [
          ["实验正文", active.plain_text],
          ...sections.map(([key, label]) => [
            label,
            active.excerpts?.[key] || active[key],
            active.excerpts?.[key] ? "正文摘录 · 本地自动归类" : "",
          ]),
        ]
      : [
          ["研究目标", project.goal],
          ["评价标准", project.criteria],
        ]
  ).filter(([, text]) => text?.trim());
  const versions = useMemo(
    () => new Map(items.map((item) => [item.record_id, item.record_version])),
    [items],
  );
  const current = useMemo(
    () =>
      evidence.filter(
        (row) => versions.get(row.record_id) === row.record_version,
      ),
    [evidence, versions],
  );
  const matches = current.find((row) => row.record_id === active?.record_id);
  const linkedIds = new Set(matches?.passages.map((p) => p.paper_id));
  const shownPapers = local
    ? papers.filter((p) => linkedIds.has(p.id))
    : papers;
  const start = local ? Math.max(index - 1, 0) : 0;
  const shownRecords = local ? records.slice(start, index + 2) : records;
  const fraction = (i: number, count: number) =>
    count > 1 ? i / (count - 1) - 0.5 : 0;

  // Each record's branches extend along its local tangent and sit behind its core.
  function branch(u: number, v: number, radius: number) {
    const c = Math.cos(face.yaw),
      s = Math.sin(face.yaw);
    return point(u * c + radius * s, v + face.rise, radius * c - u * s);
  }
  function sourcePosition(i: number) {
    const t = fraction(i, shownPapers.length + 1);
    return branch(
      t * (shownPapers.length === 1 ? 0.48 : 0.72),
      vertical ? -0.36 : -0.3 + 0.14 * t * t,
      0.035,
    );
  }
  const density = Math.sqrt(8 / Math.max(8, records.length));
  const unit =
    Math.min(32, Math.max(14, cross * 0.052)) * Math.sqrt(view.zoom) * density;
  const root: Dot = {
    key: "project",
    type: "project",
    label: project.name,
    caption:
      path.linked && project.name.length * 15 > w * 0.29 ? "课题" : undefined,
    limit: vertical ? w * 0.36 : Math.min(w * 0.43, 350),
    radius: local ? 11 : 1.72 * unit,
    ...(local ? sourcePosition(0) : position(0, 0)),
  };
  const entries = shownRecords.map((item, i) => {
    const { yaw, rise } = orbit(start + i, records.length);
    const isActive = item.record_id === active.record_id;
    const step = path.byId.get(item.record_id)!;
    const milestone = step.parents.length !== 1 || step.children.length !== 1;
    const slot = planet(i, records.length);
    const caption = item.title
      .replace(/^([A-Z]?\d+)\s*·\s*/, "")
      .replace(/（合成）$/, "");
    const coded = /^([A-Z][\w-]*\d)｜(.+)$/i.exec(caption);
    const pos = local
      ? point(0.343 * Math.sin(yaw), rise, 0.343 * Math.cos(yaw))
      : position(slot.angle, slot.orbit);
    return {
      key: item.record_id,
      label: item.title,
      caption:
        isActive || (!vertical && (milestone || records.length <= 6))
          ? coded
            ? coded[w < 950 ? 1 : 2]
            : caption
          : undefined,
      type: "record" as const,
      score: item.score,
      date: item.experiment_date,
      limit: overview
        ? Math.min(145, w * 0.23)
        : vertical
          ? w * 0.235
          : Math.min(285, w * (isActive ? 0.365 : 0.242)),
      ...slot,
      ...pos,
      radius: local
        ? isActive
          ? 14
          : 9
        : Math.max(10, unit * (1 + pos.depth / span) * (isActive ? 1.26 : 1)),
    };
  });
  const paperOrbit = 0.425;
  const sources: Dot[] = shownPapers.map((paper, i) => {
    const pos = local
      ? sourcePosition(i + 1)
      : position((circle * i) / shownPapers.length + 0.35, paperOrbit);
    return {
      key: paper.id,
      label: paper.title || paper.filename,
      type: "paper",
      limit: vertical
        ? w * 0.29
        : Math.min(300, (w * 0.84) / (shownPapers.length + 1)),
      ...pos,
      radius: local ? 7 : Math.max(5, unit * 0.49 * (1 + pos.depth / span)),
    };
  });
  const tracks = new Set(entries.map((entry) => entry.orbit));
  if (sources.length) tracks.add(paperOrbit);
  function track(orbit: number) {
    const points = Array.from({ length: 96 }, (_, i) =>
      position((circle * i) / 96, orbit),
    );
    return line(points) + "Z";
  }

  // Follow the orbit between neighbours. A link that skips a planet bends
  // inwards, so it cannot look like two dependencies.
  function connection(
    a: (typeof entries)[number],
    b: (typeof entries)[number],
  ) {
    const delta = b.angle - a.angle;
    const arc = Math.atan2(Math.sin(delta), Math.cos(delta));
    const shortcut = a.orbit === b.orbit && Math.abs(arc) > a.spacing + 0.01;
    const points: Point[] = [a];
    const gap = b.radius * (b.key === active?.record_id ? 1.7 : 1) + 3;
    for (let i = 1; i <= 36; i++) {
      const t = i / 36;
      const radius = a.orbit + (b.orbit - a.orbit) * t;
      const p = position(
        a.angle + arc * t,
        radius * (shortcut ? 1 - 0.35 * Math.sin(Math.PI * t) : 1),
      );
      if (Math.hypot(p.x - b.x, p.y - b.y) < gap) break;
      points.push(p);
    }
    return line(points);
  }
  const focus = entries.find((dot) => dot.key === active?.record_id) ?? root;
  const facts: Dot[] = (!local && active ? [] : originals).map(([label], i) => {
    const t = fraction(i, originals.length);
    const u = t * (originals.length === 2 ? 0.44 : 0.74);
    return {
      key: label,
      label,
      type: "evidence",
      radius: 6,
      ...(active
        ? branch(u, vertical ? 0.37 : 0.32 - 0.19 * t * t, 0.012)
        : point(u, 0.23, 0)),
    };
  });
  const dots: Dot[] = [
    focus,
    ...[root, ...entries, ...facts, ...sources].filter((dot) => dot !== focus),
  ];
  const captions = labels(dots, w, h, vertical, path.linked);
  const byPaper = new Map(sources.map((dot) => [dot.key, dot]));
  const byEntry = new Map(entries.map((dot) => [dot.key, dot]));
  const shownLinks = !local && highlight ? current : matches ? [matches] : [];
  const links = shownLinks.flatMap(({ record_id, passages }) => {
    const entry = byEntry.get(record_id);
    if (!entry) return [];
    return [...new Set(passages.map((p) => p.paper_id))].flatMap((id) => {
      const source = byPaper.get(id);
      if (!source || (!local && highlight && id !== highlight)) return [];
      return [{ source, entry }];
    });
  });
  const original = originals.find(([label]) => label === open);
  const graph = (
    <section
      className={`thought-graph${vertical ? " tg-small" : ""}${local ? " tg-focused" : ""}${path.linked ? " tg-directed" : ""}`}
      aria-label="科研思维链"
    >
      {sky}
      <div
        className="tg-grid"
        aria-hidden="true"
        style={{
          backgroundPosition: `${-Math.sin(view.yaw) * 62 + view.x}px ${view.rise * 180 + view.y}px`,
          transform: `perspective(340px) rotateX(${61 + Math.sin(view.pitch) * 12}deg) rotateZ(${Math.sin(view.yaw) * 6}deg)`,
        }}
      />
      <div className="tg-picker">
        {active ? (
          <>
            <Select
              className="tg-select"
              classNames={{ popup: { root: "tg-options" } }}
              aria-label="搜索记录标题或日期"
              title="按记录标题或日期搜索"
              prefix={<Search size={16} />}
              showSearch
              value={active.record_id}
              options={options}
              optionFilterProp="label"
              notFoundContent="没有匹配的实验记录"
              onSelect={choose}
            />
            <span aria-live="polite">
              {index + 1} / {records.length}
            </span>
            <button
              type="button"
              aria-label="上一条记录"
              title="按实验日期切换到上一条记录"
              disabled={index === 0}
              onClick={() => choose(records[index - 1].record_id)}
            >
              <ChevronLeft />
            </button>
            <button
              type="button"
              aria-label="下一条记录"
              title="按实验日期切换到下一条记录"
              disabled={index === records.length - 1}
              onClick={() => choose(records[index + 1].record_id)}
            >
              <ChevronRight />
            </button>
          </>
        ) : (
          <strong>{project.name}</strong>
        )}
      </div>
      <div className="tg-legend">
        <span className="tg-project">课题</span>
        <span className="tg-paper">文献</span>
        <span className="tg-record">记录</span>
        <span className="tg-evidence">{path.linked ? "前序关系" : "原文"}</span>
        {active && (
          <button
            type="button"
            aria-pressed={overview}
            aria-label="总览"
            title="总览所有记录与文献"
            onClick={() => {
              if (overview) turn(target);
              else setOverview(true);
            }}
          >
            <Orbit />
            {w >= 310 && "总览"}
          </button>
        )}
        <button
          type="button"
          title={expandLabel}
          aria-label={expandLabel}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
          {w >= 500 && expandLabel}
        </button>
      </div>
      <div
        ref={stage}
        className="tg-stage"
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerMove={move}
        onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
      >
        <svg className="tg-edges" aria-hidden="true">
          <defs>
            {["project", "paper", "evidence", "time"].map((type) => (
              <marker
                key={type}
                className={`tg-${type}`}
                id={uid + type}
                viewBox="0 0 7 6"
                refX="7"
                refY="3"
                markerWidth="10"
                markerHeight="9"
                orient="auto"
                markerUnits="userSpaceOnUse"
              >
                <path d="M0 0L7 3L0 6L2 3Z" fill="currentColor" />
              </marker>
            ))}
          </defs>
          {!local &&
            Array.from(tracks, (r) => (
              <path
                key={r}
                className={
                  r === paperOrbit ? "tg-orbit tg-paper" : "tg-orbit tg-record"
                }
                d={track(r)}
              />
            ))}
          {!path.linked &&
            (focused ? [focus] : [...entries, ...sources]).map((dot) => (
              <path
                key={dot.key}
                className="tg-project tg-membership"
                opacity={dot === focus || dot.key === highlight ? 0.64 : 0.13}
                d={curve(
                  root,
                  dot,
                  focused
                    ? 0.08
                    : (vertical ? -1 : 1) *
                        (dot.type === "record" ? -0.23 : 0.18),
                )}
                markerEnd={`url(#${uid}project)`}
              />
            ))}
          {links.map((link) => (
            <path
              key={link.source.key + link.entry.key}
              className="tg-match tg-paper"
              d={fan(link.source, link.entry)}
              markerEnd={`url(#${uid}paper)`}
            />
          ))}
          {path.linked
            ? path.steps.flatMap((step) =>
                step.parents.map((parent) => {
                  const from = parent.record.record_id,
                    to = step.record.record_id;
                  const a = byEntry.get(from)!,
                    b = byEntry.get(to)!;
                  const upstream =
                    step === path.active || path.upstream.has(step);
                  const downstream =
                    parent === path.active || path.downstream.has(parent);
                  return (
                    <path
                      key={from + to}
                      data-from={from}
                      data-to={to}
                      className="tg-predecessor"
                      d={connection(a, b)}
                      opacity={overview || upstream || downstream ? 1 : 0.32}
                      markerEnd={`url(#${uid}time)`}
                    />
                  );
                }),
              )
            : entries.slice(1).map((dot, i) => {
                const previous = entries[i];
                const d = local
                  ? curve(previous, dot, vertical ? -0.14 : 0.14)
                  : connection(previous, dot);
                return previous.date === dot.date ? (
                  <path key={dot.key} className="tg-same-day" d={d} />
                ) : (
                  <g key={dot.key}>
                    <path
                      className="tg-time"
                      d={d}
                      markerEnd={`url(#${uid}time)`}
                    />
                    <path className="tg-flow" d={d} />
                  </g>
                );
              })}
          {facts.map((dot) => (
            <path
              key={dot.key}
              className="tg-evidence"
              d={fan(focus, dot)}
              markerEnd={`url(#${uid}evidence)`}
            />
          ))}
        </svg>
        {dots.map((dot, i) => {
          const step =
            path.linked && dot.type === "record"
              ? path.byId.get(dot.key)
              : undefined;
          const muted =
            step &&
            focused &&
            step !== path.active &&
            !path.upstream.has(step) &&
            !path.downstream.has(step);
          const name =
            dot.type === "record"
              ? `${dot.label}，价值分 ${dot.score}`
              : dot.type === "paper"
                ? `查看文献《${dot.label}》`
                : dot.type === "project"
                  ? `课题 · ${dot.label}，复位视角`
                  : `查看${dot.label}原文`;
          return (
            <button
              type="button"
              key={dot.key}
              title={dot.date ? dot.date + " · " + name : name}
              aria-label={name}
              data-muted={muted || undefined}
              aria-pressed={dot.type === "record" ? dot === focus : undefined}
              className={`tg-dot tg-${dot.type}${links.some((link) => link.source === dot || link.entry === dot) ? " tg-linked" : ""}`}
              style={
                {
                  left: dot.x,
                  top: dot.y,
                  zIndex: Math.round(100 + (100 * dot.depth) / span),
                  "--radius": dot.radius + "px",
                  "--light":
                    (local
                      ? 32
                      : 50 - 19 * Math.tanh((dot.x - root.x) / (span * 0.13))) +
                    "%",
                } as CSSProperties
              }
              onMouseEnter={() =>
                !local && dot.type === "paper" && setHighlight(dot.key)
              }
              onMouseLeave={() => setHighlight(undefined)}
              onFocus={() =>
                !local && dot.type === "paper" && setHighlight(dot.key)
              }
              onBlur={() => setHighlight(undefined)}
              onClick={() => {
                if (dot.type === "evidence") setOpen(dot.label);
                else if (dot.type === "record") choose(dot.key);
                else if (dot.type === "paper") onPaper(dot.key);
                else turn(target);
              }}
            >
              {step ? (
                <>
                  <b className="tg-number">{step.number}</b>
                  {captions[i] && (
                    <span className="tg-milestone" style={captions[i]}>
                      {dot.caption}
                    </span>
                  )}
                </>
              ) : (
                <i
                  style={{
                    transform: local
                      ? "scale(" + (1 + (dot.depth / span) * 0.65) + ")"
                      : undefined,
                  }}
                />
              )}
              {(step || (path.linked && dot.type === "paper")) && (
                <span
                  className="tg-hover"
                  style={{
                    left: Math.max(20 - dot.x, Math.min(-94, w - dot.x - 208)),
                    ...(dot.y < 90
                      ? { top: dot.radius + 23, bottom: "auto" }
                      : {}),
                  }}
                >
                  {dot.label}
                  {step && " · " + dot.score + " 分"}
                </span>
              )}
              {!step && captions[i] && (
                <span className="tg-label" style={captions[i]}>
                  <span>
                    {dot.type === "project" && dot.caption
                      ? dot.caption
                      : dot.label}
                  </span>
                  {!overview && dot.score != null && <b>{dot.score} 分</b>}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="tg-relations">
        {path.active && path.linked ? (
          <>
            <span>
              <i className="tg-chronology" />
              {path.upstream.size || path.downstream.size
                ? `上游 ${path.upstream.size} · 下游 ${path.downstream.size}`
                : "独立记录"}
            </span>
            <Link to={"/records/" + active.record_id}>打开记录 ↗</Link>
          </>
        ) : (
          active && (
            <span title="沿实验日期从早到晚排列。同日记录并列，日期先后不表示因果。">
              <i className="tg-chronology" />
              {vertical ? "按日期排列" : "日期顺序 · " + active.experiment_date}
            </span>
          )
        )}
        {links.length > 0 && !(vertical && path.linked) && (
          <span title="箭头从检索到的文献指向关联记录，关联不表示因果。">
            <i className="tg-retrieval" />
            {highlight
              ? `关联 ${links.length} 条记录`
              : `关联 ${links.length} 篇`}
          </span>
        )}
        {!!matches?.passages.length && (
          <button type="button" onClick={() => setOpen("关联依据")}>
            查看关联依据
          </button>
        )}
      </div>
      <div className="tg-controls">
        <span>
          {w < 480
            ? "拖动旋转 · 双指缩放"
            : "拖动旋转 · 滚轮缩放 · Shift + 拖动平移"}
        </span>
        <button
          type="button"
          title="缩小"
          aria-label="缩小"
          onClick={() => zoom(0.83)}
        >
          <Minus />
        </button>
        <button
          type="button"
          title="放大"
          aria-label="放大"
          onClick={() => zoom(1.2)}
        >
          <Plus />
        </button>
        {active && (
          <button
            type="button"
            title="聚焦记录"
            aria-label="聚焦记录"
            aria-pressed={focused}
            onClick={() => choose(active.record_id)}
          >
            <Focus />
            {w >= 590 && "聚焦"}
          </button>
        )}
        <button
          type="button"
          title="复位视角"
          aria-label="复位视角"
          onClick={() => turn(target)}
        >
          <RotateCcw />
        </button>
      </div>
      <Modal
        title={open && open + "原文"}
        open={!!original}
        onCancel={() => setOpen(undefined)}
        footer={null}
      >
        <p className="tg-source">
          {active
            ? [active.experiment_date, active.title, original?.[2]]
                .filter(Boolean)
                .join(" · ")
            : project.name}
        </p>
        <p className="tg-original">{original?.[1]}</p>
      </Modal>
      <Modal
        title="关联依据"
        open={open === "关联依据"}
        onCancel={() => setOpen(undefined)}
        footer={null}
        width={640}
      >
        <p className="tg-source">{active?.title}</p>
        <p>{matches?.summary}</p>
        <p className="tg-source">
          以下为检索到的相似段落。文字相关性与实验日期先后均不能证明因果关系。
        </p>
        {matches && (
          <div className="tg-passages">
            <Citations projectId={project.id} passages={matches.passages} />
          </div>
        )}
      </Modal>
    </section>
  );
  return expanded ? (
    <Modal
      open
      zIndex={900}
      className="tg-screen"
      width="100%"
      closable={false}
      keyboard={!open}
      onCancel={() => setExpanded(false)}
      footer={null}
    >
      {graph}
    </Modal>
  ) : (
    <>
      {graph}
      <RecordPathBrowser path={path} choose={choose} />
    </>
  );
}
