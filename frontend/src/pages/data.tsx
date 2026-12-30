import { useState } from "react";
import { Tabs } from "antd";
import {
  Database,
  Files,
  FlaskConical,
  GitBranch,
  Layers3,
  LineChart,
  Paperclip,
} from "lucide-react";
import { FeatureCard, PageTitle } from "../components";

export default function DataPage() {
  const [tab, setTab] = useState("samples");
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
        <>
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
          <div className="two-columns spaced">
            <FeatureCard icon={Layers3} title="样品列表" tall />
            <FeatureCard icon={GitBranch} title="使用历史" tall />
            <FeatureCard icon={LineChart} title="测量结果" tall />
            <FeatureCard icon={Paperclip} title="关联资料" tall />
          </div>
        </>
      ) : (
        <>
          <div className="data-hero card">
            <span className="data-icon">
              <Files size={36} strokeWidth={1} />
            </span>
            <div>
              <span className="eyebrow">BACK TO THE ORIGINAL</span>
              <h2>让研究依据触手可及</h2>
              <p>照片、仪器文件与表格，连接当时的实验现场。</p>
            </div>
          </div>
          <div className="two-columns spaced">
            <FeatureCard icon={Files} title="资料库" tall />
            <FeatureCard icon={Database} title="资料与引用" tall />
          </div>
        </>
      )}
    </>
  );
}
