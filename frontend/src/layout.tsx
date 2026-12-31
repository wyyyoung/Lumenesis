import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Button, Drawer, Input, Modal } from "antd";
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  CircleHelp,
  FlaskConical,
  FolderOpen,
  LayoutDashboard,
  PanelLeft,
  Menu,
  Plus,
  Search,
  Settings2,
  SquarePen,
  Sparkles,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, params, type Project, type RecordItem } from "./api";

const navigation = [
  { to: "/", label: "工作台", en: "Workspace", icon: LayoutDashboard },
  { to: "/projects", label: "课题", en: "Research projects", icon: FolderOpen },
  { to: "/records", label: "实验记录", en: "Lab notebook", icon: BookOpen },
  {
    to: "/data",
    label: "样品与数据",
    en: "Samples & data",
    icon: FlaskConical,
  },
  {
    to: "/assistant",
    label: "格物助手",
    en: "Research assistant",
    icon: Sparkles,
  },
];

export function LumenMark({ size = 34 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
    >
      <path
        fill="#a885ff"
        d="M22 3a2 2 0 0 1 4 0C28 15 33 20 45 22a2 2 0 0 1 0 4C33 28 28 33 26 45a2 2 0 0 1-4 0C20 33 15 28 3 26a2 2 0 0 1 0-4C15 20 20 15 22 3Z"
      />
      <path
        fill="#78edf8"
        d="M24 3v21L3 24C16 22 22 16 24 3Zm0 42V24h21C32 26 26 32 24 45Z"
      />
      <circle cx="38" cy="9" r="4" fill="#ff85d0" />
    </svg>
  );
}

export function Layout() {
  const [collapsed, setCollapsed] = useState(false);
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<Project[]>("/projects"),
  });
  const [mobile, setMobile] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [settings, setSettings] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const search = useQuery({
    queryKey: ["search", query],
    enabled: searchOpen && !!query.trim(),
    queryFn: async () => {
      const [projects, records] = await Promise.all([
        api<Project[]>("/projects" + params({ q: query })),
        api<RecordItem[]>("/records" + params({ q: query })),
      ]);
      return { projects, records };
    },
  });
  useEffect(() => {
    setMobile(false);
    setSearchOpen(false);
  }, [location.pathname]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const current =
    navigation.find(
      (item) => item.to !== "/" && location.pathname.startsWith(item.to),
    ) || navigation[0];
  const newRecord = location.pathname.startsWith("/projects/")
    ? "/records/new?project=" + location.pathname.split("/")[2]
    : "/records/new";
  const sidebar = (
    <>
      <div className="brand-row">
        <NavLink to="/" className="brand" aria-label="格物 Lumenesis">
          <LumenMark />
          <strong>Lumenesis</strong>
        </NavLink>
        <button
          className="side-toggle"
          aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
          onClick={() => setCollapsed(!collapsed)}
        >
          <PanelLeft size={18} />
        </button>
      </div>
      <NavLink className="new-note" to={newRecord} aria-label="新建记录">
        <SquarePen size={18} />
        <span>新建记录</span>
      </NavLink>
      <nav>
        {navigation.map(({ to, label, en, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            aria-label={label + " " + en}
            title={label}
            end={to === "/"}
            className={({ isActive }) =>
              "nav-link" + (isActive ? " active" : "")
            }
          >
            <Icon size={20} strokeWidth={1.5} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="side-projects">
        <div className="nav-caption">最近课题</div>
        {projects.data?.slice(0, 8).map((p) => (
          <NavLink to={"/projects/" + p.id} key={p.id} title={p.name}>
            <span />
            {p.name}
          </NavLink>
        ))}
        {!projects.data?.length && (
          <NavLink to="/projects">
            <Plus size={15} />
            建立第一个课题
          </NavLink>
        )}
      </div>
      <button
        aria-label="工作区设置"
        className="workspace-button"
        onClick={() => setSettings(true)}
      >
        <span className="avatar">我</span>
        <span>
          本地工作区<small>个人空间</small>
        </span>
        <Settings2 size={17} />
      </button>
    </>
  );
  return (
    <div
      className={
        "app" +
        (collapsed ? " collapsed" : "") +
        (location.pathname.startsWith("/assistant") ? " assistant-app" : "")
      }
    >
      <aside className="sidebar">{sidebar}</aside>
      <Drawer
        placement="left"
        width={260}
        open={mobile}
        onClose={() => setMobile(false)}
        styles={{ body: { padding: 0, background: "#0c1223" } }}
      >
        <div className="mobile-sidebar">{sidebar}</div>
      </Drawer>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumbs">
            <Button
              className="mobile-menu"
              type="text"
              aria-label="打开导航"
              icon={<Menu size={20} />}
              onClick={() => setMobile(true)}
            />
            <span>格物工作区</span>
            <ChevronRight size={13} />
            <strong>{current.label}</strong>
          </div>
          <div className="top-actions">
            <button
              className="global-search"
              aria-label="搜索工作区"
              onClick={() => setSearchOpen(true)}
            >
              <Search size={17} />
              <span>搜索课题、记录与发现</span>
              <kbd>Ctrl K</kbd>
            </button>
            <Button
              type="primary"
              icon={<Plus size={16} />}
              onClick={() => navigate(newRecord)}
            >
              新建记录
            </Button>
          </div>
        </header>
        <main className="page-content">
          <Outlet />
        </main>
      </div>
      <Modal
        title="搜索工作区"
        open={searchOpen}
        onCancel={() => setSearchOpen(false)}
        footer={null}
        width={650}
        destroyOnClose
      >
        <Input
          autoFocus
          size="large"
          prefix={<Search size={18} />}
          placeholder="输入课题名称、记录标题或正文"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="search-results">
          {search.isFetching && <p>正在查找…</p>}
          {search.error && <p role="alert">{search.error.message}</p>}
          {search.data && (
            <>
              <div className="eyebrow">
                课题 · {search.data.projects.length}
              </div>
              {search.data.projects.map((project) => (
                <button
                  key={project.id}
                  onClick={() => navigate("/projects/" + project.id)}
                >
                  <FolderOpen size={16} />
                  {project.name}
                  <ArrowUpRight size={14} />
                </button>
              ))}
              <div className="eyebrow">
                实验记录 · {search.data.records.length}
              </div>
              {search.data.records.map((record) => (
                <button
                  key={record.id}
                  onClick={() => navigate("/records/" + record.id)}
                >
                  <BookOpen size={16} />
                  {record.title}
                  <ArrowUpRight size={14} />
                </button>
              ))}
              {!search.data.projects.length && !search.data.records.length && (
                <p>没有找到相关课题或记录。</p>
              )}
            </>
          )}
        </div>
      </Modal>
      <Modal
        title="我的科研空间"
        open={settings}
        onCancel={() => setSettings(false)}
        footer={<Button onClick={() => setSettings(false)}>完成</Button>}
      >
        <div className="workspace-info">
          <span className="avatar large">我</span>
          <div>
            <h3>本地工作区</h3>
            <p>个人科研记录与课题</p>
          </div>
        </div>
        <div className="settings-line">
          <CircleHelp size={17} />
          <span>课题、记录与历史版本保存在本机。</span>
        </div>
      </Modal>
    </div>
  );
}
