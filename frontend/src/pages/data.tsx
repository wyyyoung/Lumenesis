import { useState } from "react";
import { Alert, Button, Card, Empty, Space, Table, Tabs } from "antd";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, type LabField, type RecordItem } from "../api";
import { PageTitle } from "../components";

function downloadTable(field: LabField, title: string) {
  const rows = [field.columns || [], ...(field.value as string[][])];
  const csv = rows.map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${title}_${field.label}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function DataPage() {
  const [tab, setTab] = useState("samples");
  const query = useQuery({ queryKey: ["data-records"], queryFn: () => api<RecordItem[]>("/records") });
  const tables = (query.data || []).flatMap(record => (record.fields || [])
    .filter(field => field.type === "table" && Array.isArray(field.value))
    .map((field, index) => ({ record, field, key: `${record.id}-${index}` })));
  const visible = tables.filter(({ field }) => tab === "samples" ? field.label === "样品台账" : field.label !== "样品台账");
  return (
    <>
      <PageTitle eyebrow="SAMPLES & DATA" title="每一份数据，都有来处。" description="查看样品、测量表格和取样日志，追溯对应的实验记录。" />
      <Tabs activeKey={tab} onChange={setTab} items={[{ key: "samples", label: "样品台账" }, { key: "sources", label: "原始资料" }]} />
      {query.error && <Alert type="error" message="资料读取失败" action={<Button onClick={() => query.refetch()}>重试</Button>} />}
      {query.isPending && <Card loading />}
      {!query.isPending && !query.error && visible.length === 0 && <Empty description="暂无关联表格" />}
      <Space direction="vertical" size="large" style={{ width: "100%" }}>
        {visible.map(({ record, field, key }) => (
          <Card key={key} title={field.label} extra={<Button onClick={() => downloadTable(field, record.title)}>下载 CSV</Button>}>
            <p><Link to={`/records/${record.id}`}>{record.title}</Link> · {record.experiment_date}</p>
            <Table size="small" scroll={{ x: "max-content" }}
              columns={(field.columns || []).map((title, index) => ({ title, dataIndex: String(index), key: String(index) }))}
              dataSource={(field.value as string[][]).map((row, index) => Object.assign({ key: index }, Object.fromEntries(row.map((value, column) => [String(column), value]))))}
              pagination={{ pageSize: 10, hideOnSinglePage: true }} />
          </Card>
        ))}
      </Space>
    </>
  );
}
