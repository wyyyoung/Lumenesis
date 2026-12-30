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
  Leaf,
  Menu,
  Plus,
  Search,
  Settings2,
  Sprout,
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

export function Layout() {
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
  const current =
    navigation.find(
      (item) => item.to !== "/" && location.pathname.startsWith(item.to),
    ) || navigation[0];
  const sidebar = (
    <>
      <NavLink to="/" className="brand">
        <span className="brand-mark">
          <Sprout size={30} strokeWidth={1.5} />
        </span>
        <span>
          <strong>格物</strong>
          <small>AN GENESIS</small>
        </span>
      </NavLink>
      <div className="nav-caption">我的科研空间</div>
      <nav>
        {navigation.map(({ to, label, en, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === "/"}
            className={({ isActive }) =>
              "nav-link" + (isActive ? " active" : "")
            }
          >
            <Icon size={20} strokeWidth={1.5} />
            <span>
              {label}
              <small>{en}</small>
            </span>
            <ChevronRight className="nav-arrow" size={14} />
          </NavLink>
        ))}
      </nav>
      <div className="sidebar-grow" />
      <div className="sidebar-note">
        <Leaf size={24} strokeWidth={1.2} />
        <p>
          让每一次探索
          <br />
          都有迹可循。
        </p>
        <span>OBSERVE. CONNECT. DISCOVER.</span>
      </div>
      <button className="workspace-button" onClick={() => setSettings(true)}>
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
        (location.pathname.startsWith("/assistant") ? " assistant-app" : "")
      }
    >
      <aside className="sidebar">{sidebar}</aside>
      <Drawer
        placement="left"
        width={260}
        open={mobile}
        onClose={() => setMobile(false)}
        styles={{ body: { padding: 0, background: "#5c4033" } }}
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
            <span>我的科研空间</span>
            <ChevronRight size={13} />
            <strong>{current.label}</strong>
          </div>
          <div className="top-actions">
            <button
              className="global-search"
              onClick={() => setSearchOpen(true)}
            >
              <Search size={17} />
              <span>搜索课题、记录与发现</span>
              <kbd>⌕</kbd>
            </button>
            <Button
              type="primary"
              icon={<Plus size={16} />}
              onClick={() => navigate("/records/new")}
            >
              新建记录
            </Button>
          </div>
        </header>
        <main className="page-content">
          <Outlet />
        </main>
        <footer className="app-footer">
          <span>溯光 · 格物</span>
          <span>
            让科研经验，生长为新的发现 <Sprout size={13} />
          </span>
        </footer>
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
