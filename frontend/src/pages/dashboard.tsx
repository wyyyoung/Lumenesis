import { Button } from "antd";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Bell,
  BookOpen,
  CalendarDays,
  FlaskConical,
  FolderOpen,
  Leaf,
  Plus,
  Sparkles,
  Sprout,
} from "lucide-react";
import { api, formatDate, today, type Dashboard } from "../api";
import {
  CardTitle,
  Empty,
  Failure,
  FeatureCard,
  Loading,
  MoreLink,
  Status,
} from "../components";
import { NotificationPanel } from "../research";

export default function DashboardPage() {
  const result = useQuery({
    queryKey: ["dashboard", today()],
    queryFn: () => api<Dashboard>("/dashboard?today=" + today()),
  });
  if (result.isPending) return <Loading />;
  if (result.isError)
    return <Failure error={result.error} retry={result.refetch} />;
  const data = result.data;
  const stats = [
    {
      label: "今日记录",
      value: data.today_records,
      unit: "条",
      icon: BookOpen,
    },
    {
      label: "进行中的课题",
      value: data.active_projects,
      unit: "项",
      icon: FolderOpen,
    },
    {
      label: "累计实验记录",
      value: data.total_records,
      unit: "条",
      icon: FlaskConical,
    },
    {
      label: "待续写的草稿",
      value: data.draft_records,
      unit: "条",
      icon: Leaf,
    },
  ];
  return (
    <>
      <div className="dashboard-greeting">
        <span className="eyebrow">YOUR RESEARCH, GROWING EVERY DAY</span>
        <span className="date-note">
          <CalendarDays size={15} />
          {formatDate(today())}
        </span>
      </div>
      <section className="hero">
        <div className="hero-copy">
          <div className="hero-label">
            <span />
            真实记录，持续发现
          </div>
          <h1>
            从每一次观察，
            <br />
            走向<span>新的发现。</span>
          </h1>
          <p>
            记录实验的来路，让零散的观察与思考，
            <br className="desktop-break" />
            慢慢生长为有据可循的科研经验。
          </p>
          <div className="hero-actions">
            <Link to="/records/new">
              <Button type="primary" size="large" icon={<Plus size={17} />}>
                记录一次实验
              </Button>
            </Link>
            <Link to="/projects" className="text-action">
              回到我的课题 <ArrowRight size={16} />
            </Link>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="art-sun" />
          <div className="plant-disc">
            <Sprout size={162} strokeWidth={0.7} />
          </div>
          <span className="art-note top">OBSERVATION</span>
          <span className="art-note bottom">A little closer to discovery.</span>
          <span className="art-dot dot-one" />
          <span className="art-dot dot-two" />
          <Leaf className="floating-leaf" size={27} strokeWidth={1} />
        </div>
      </section>
      <div className="stats-grid">
        {stats.map(({ label, value, unit, icon: Icon }, index) => (
          <div className="stat-card" key={label}>
            <div className="stat-top">
              <span>{label}</span>
              <span className={"stat-icon tone-" + index}>
                <Icon size={19} strokeWidth={1.5} />
              </span>
            </div>
            <div className="stat-number">
              {String(value).padStart(2, "0")}
              <small>{unit}</small>
            </div>
          </div>
        ))}
      </div>
      <div className="dashboard-columns">
        <div className="dashboard-main">
          <section className="card">
            <CardTitle
              icon={BookOpen}
              title="最近的实验记录"
              extra={<MoreLink to="/records" />}
            />
            {data.recent_records.length ? (
              <div className="recent-records">
                {data.recent_records.map((record) => (
                  <Link
                    key={record.id}
                    className="record-row"
                    to={"/records/" + record.id}
                  >
                    <span className="record-date">
                      <b>{record.experiment_date.slice(8)}</b>
                      <small>{record.experiment_date.slice(5, 7)} 月</small>
                    </span>
                    <div className="row-main">
                      <h3>{record.title}</h3>
                      <p>{record.excerpt || "实验观察与思考"}</p>
                    </div>
                    <Status value={record.status} />
                    <ArrowRight size={16} />
                  </Link>
                ))}
              </div>
            ) : (
              <Empty
                title="记下今天的第一次观察"
                description="一次实验、一个现象，或一个值得追问的想法。"
                to="/records/new"
                action="新建实验记录"
              />
            )}
          </section>
          <section className="card">
            <CardTitle
              icon={FolderOpen}
              title="正在探索的课题"
              extra={<MoreLink to="/projects" />}
            />
            {data.recent_projects.length ? (
              <div className="mini-project-grid">
                {data.recent_projects.map((project) => (
                  <Link
                    className="mini-project"
                    to={"/projects/" + project.id}
                    key={project.id}
                  >
                    <FolderOpen size={20} />
                    <Status value={project.status} />
                    <h3>{project.name}</h3>
                    <p>
                      {project.goal ||
                        project.description ||
                        "从一个问题开始，积累每一步探索。"}
                    </p>
                  </Link>
                ))}
              </div>
            ) : (
              <Empty
                title="为探索确定一个方向"
                description="将目标、实验和思考收拢在同一个课题中。"
                to="/projects"
                action="建立课题"
              />
            )}
          </section>
        </div>
        <div className="dashboard-side">
          <NotificationPanel compact />
          <FeatureCard icon={CalendarDays} title="接下来的验证安排" />
          <FeatureCard icon={Sparkles} title="可复用的方法与经验" />
        </div>
      </div>
    </>
  );
}
