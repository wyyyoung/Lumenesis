import { useState } from "react";
import { Button } from "antd";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  BookOpen,
  FolderOpen,
  FolderPlus,
  Sparkles,
} from "lucide-react";
import { api, today, type Dashboard } from "../api";
import { CardTitle, Failure, Loading, MoreLink, Status } from "../components";
import { NotificationPanel } from "../research";
import { QuickEntry } from "../quick-entry";
import { ProjectModal } from "./projects";

export default function DashboardPage() {
  const [creating, setCreating] = useState(false);
  const result = useQuery({
    queryKey: ["dashboard", today()],
    queryFn: () => api<Dashboard>("/dashboard?today=" + today()),
  });
  if (result.isPending) return <Loading />;
  if (!result.data)
    return <Failure error={result.error} retry={result.refetch} />;
  const data = result.data;
  return (
    <div className="home-page">
      <section className="home-intro">
        <h1>
          从每一次观察，<em>走向新的发现</em>
        </h1>
        <div className="home-links">
          <Button
            type="text"
            onClick={() => setCreating(true)}
            icon={<FolderPlus size={16} />}
          >
            新建课题
          </Button>
          <Link to="/assistant">
            <Sparkles size={16} />
            询问格物助手
          </Link>
        </div>
      </section>
      <QuickEntry />
      <div className="workspace-summary">
        <span>
          今日记录 <b>{data.today_records}</b>
        </span>
        <span>
          进行中的课题 <b>{data.active_projects}</b>
        </span>
        <span>
          累计记录 <b>{data.total_records}</b>
        </span>
        <span>
          草稿 <b>{data.draft_records}</b>
        </span>
      </div>
      <div className="home-columns">
        <section className="card">
          <CardTitle
            icon={FolderOpen}
            title="最近课题"
            extra={<MoreLink to="/projects" />}
          />
          {data.recent_projects.length ? (
            data.recent_projects.map((project) => (
              <Link
                key={project.id}
                className="record-row"
                to={"/projects/" + project.id}
              >
                <div className="row-main">
                  <h3>{project.name}</h3>
                  <p>
                    {project.goal ||
                      project.description ||
                      "查看实验与 3D 思维链"}
                  </p>
                </div>
                <ArrowUpRight size={16} />
              </Link>
            ))
          ) : (
            <button className="home-start" onClick={() => setCreating(true)}>
              <FolderPlus size={22} />
              建立课题，开始记录和评估实验
            </button>
          )}
        </section>
        <section className="card">
          <CardTitle
            icon={BookOpen}
            title="最近的实验记录"
            extra={<MoreLink to="/records" />}
          />
          {data.recent_records.length ? (
            data.recent_records.map((record) => (
              <Link
                key={record.id}
                className="record-row"
                to={"/records/" + record.id}
              >
                <div className="row-main">
                  <h3>{record.title}</h3>
                  <p>
                    {record.experiment_date} ·{" "}
                    {record.excerpt || record.results || "实验记录"}
                  </p>
                </div>
                <Status value={record.status} />
              </Link>
            ))
          ) : (
            <Link className="home-start" to="/records/new">
              <BookOpen size={22} />
              打开实验手记，选择模板
            </Link>
          )}
        </section>
      </div>
      <NotificationPanel compact />
      <ProjectModal open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}
