import { useState } from "react";
import { Button, Tabs } from "antd";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowUpRight, Download, Files, FlaskConical } from "lucide-react";
import { api, type LabField, type RecordItem } from "../api";
import { Empty, Failure, Loading, PageTitle } from "../components";
import { LabFields } from "../lab-fields";

function downloadTable(field: LabField, title: string) {
  const rows = [field.columns!, ...(field.value as string[][])];
  const csv = rows
    .map((row) =>
      row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${title}_${field.label}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function DataPage() {
  const [tab, setTab] = useState("samples");
  const records = useQuery({
    queryKey: ["records", "", "", ""],
    queryFn: () => api<RecordItem[]>("/records"),
  });
  const tables = records.data?.flatMap((record) =>
    record.fields
      .filter(
        (field) =>
          field.type === "table" &&
          Array.isArray(field.value) &&
          field.value.length > 0 &&
          (field.label === "样品台账") === (tab === "samples"),
      )
      .map((field) => ({ record, field })),
  );
  return (
    <>
      <PageTitle
        eyebrow="SAMPLES & DATA"
        title="每一份数据，都有来处。"
        description="从一块样品的经历，追溯每一次实验与测量。"
      />
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: "samples",
            label: (
              <span className="icon-label">
                <FlaskConical size={16} />
                样品台账
              </span>
            ),
          },
          {
            key: "sources",
            label: (
              <span className="icon-label">
                <Files size={16} />
                原始资料
              </span>
            ),
          },
        ]}
      />
      {tab === "samples" ? (
        <div className="data-hero card">
          <span className="data-icon">
            <FlaskConical size={36} strokeWidth={1} />
          </span>
          <div>
            <span className="eyebrow">THE STORY OF EVERY SAMPLE</span>
            <h2>连接样品、实验与证据</h2>
            <p>沿着样品的使用过程，回看条件、观察与变化。</p>
          </div>
          <div className="data-steps" aria-hidden="true">
            <span />
            <i />
            <span />
            <i />
            <span />
          </div>
        </div>
      ) : (
        <div className="data-hero card">
          <span className="data-icon">
            <Files size={36} strokeWidth={1} />
          </span>
          <div>
            <span className="eyebrow">BACK TO THE ORIGINAL</span>
            <h2>让研究依据触手可及</h2>
            <p>从测量表格与取样日志回到实验记录，或下载原始读数。</p>
          </div>
        </div>
      )}
      {records.isPending ? (
        <Loading />
      ) : records.isError ? (
        <Failure error={records.error} retry={records.refetch} />
      ) : !tables?.length ? (
        <Empty
          title="暂无关联表格"
          description={
            tab === "samples"
              ? "在实验记录中填写名为“样品台账”的表格，即可在此查看。"
              : "实验记录中除样品台账以外的表格会显示在这里。"
          }
        />
      ) : (
        tables.map(({ record, field }, index) => (
          <article className="card spaced" key={`${record.id}-${index}`}>
            <div className="card-title">
              <div className="row-main">
                <h3>
                  <Link to={`/records/${record.id}`}>
                    {record.title} <ArrowUpRight size={14} />
                  </Link>
                </h3>
                <p>
                  {record.experiment_date} ·{" "}
                  {record.status === "draft" ? "草稿" : "已提交"}
                </p>
              </div>
              <Button
                icon={<Download size={15} />}
                onClick={() => downloadTable(field, record.title)}
              >
                下载 CSV
              </Button>
            </div>
            <LabFields fields={[field]} />
          </article>
        ))
      )}
    </>
  );
}
