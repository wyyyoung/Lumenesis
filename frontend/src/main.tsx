import React from "react";
import ReactDOM from "react-dom/client";
import { App as AntApp, Button, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createBrowserRouter,
  Link,
  RouterProvider,
  useRouteError,
} from "react-router-dom";
import { Layout } from "./layout";
import DashboardPage from "./pages/dashboard";
import ProjectsPage, { ProjectDetailPage } from "./pages/projects";
import RecordsPage, { RecordPage } from "./pages/records";
import DataPage from "./pages/data";
import AssistantPage from "./pages/assistant";
import "./style.css";

const client = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: false },
  },
});
function ErrorPage() {
  const error = useRouteError();
  return (
    <div className="route-error">
      <h1>页面暂时无法打开</h1>
      <p>{error instanceof Error ? error.message : "请核对页面地址后重试。"}</p>
      <Link to="/">
        <Button>返回工作台</Button>
      </Link>
    </div>
  );
}
const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <ErrorPage />,
    children: [
      { path: "/", element: <DashboardPage /> },
      { path: "/projects", element: <ProjectsPage /> },
      { path: "/projects/:id", element: <ProjectDetailPage /> },
      { path: "/records", element: <RecordsPage /> },
      { path: "/records/new", element: <RecordPage /> },
      { path: "/records/:id", element: <RecordPage /> },
      { path: "/data", element: <DataPage /> },
      { path: "/assistant", element: <AssistantPage /> },
      { path: "/assistant/new", element: <AssistantPage /> },
      { path: "/assistant/:id", element: <AssistantPage /> },
      { path: "*", element: <ErrorPage /> },
    ],
  },
]);
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        token: {
          colorPrimary: "#5c4033",
          colorSuccess: "#8b9d77",
          colorInfo: "#75a191",
          colorWarning: "#d4a373",
          colorText: "#443b33",
          colorTextSecondary: "#8b8377",
          colorBorder: "#e5ded3",
          colorBgContainer: "#fffdfa",
          colorBgElevated: "#fffdfa",
          borderRadius: 9,
          fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif',
          fontSize: 14,
          controlHeight: 38,
        },
        components: {
          Button: { primaryShadow: "none" },
          Tabs: {
            inkBarColor: "#8b9d77",
            itemSelectedColor: "#5c4033",
            itemColor: "#938a7c",
          },
          Input: { activeShadow: "0 0 0 2px #8b9d7714" },
          Modal: { contentBg: "#fffdfa", headerBg: "#fffdfa" },
        },
      }}
    >
      <AntApp>
        <QueryClientProvider client={client}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>
  </React.StrictMode>,
);
