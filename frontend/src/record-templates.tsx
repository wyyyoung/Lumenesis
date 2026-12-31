import { useState } from "react";
import { Alert, App, Button, Input, Modal, Radio, Spin } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookmarkPlus,
  CalendarDays,
  Check,
  FileText,
  Blocks,
  FolderOpen,
  LayoutTemplate,
  NotebookPen,
  Plus,
  Trash2,
} from "lucide-react";
import {
  api,
  emptyDocument,
  write,
  type RecordItem,
  type LabField,
} from "./api";
import { Failure } from "./components";
import {
  ContentPreview,
  kinds,
  recordContent,
  sections,
  type RecordContent,
} from "./record-content";
import { FieldDesigner } from "./field-designer";
import { emptyFields, firstAnswer, invalidNumber } from "./lab-fields";
import "./templates.css";

export type Template = RecordContent & { id: string; name: string };
type Draft = RecordContent & Pick<RecordItem, "title" | "experiment_date">;
const path = "/record-templates";

function outline(
  name: string,
  kind: string,
  headings: string[],
  conditions: string,
  fields: LabField[],
): Template {
  return {
    id: name,
    fields,
    name,
    kind,
    body: {
      type: "doc",
      content: headings.flatMap((text) => [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text }],
        },
        { type: "paragraph" },
      ]),
    },
    conditions,
    results: "",
    thoughts: "",
    next_steps: "",
  };
}

const section = (label: string): LabField => ({ type: "section", label });
const note = (label: string): LabField => ({ type: "text", label });
const number = (label: string, unit: string): LabField => ({
  type: "number",
  label,
  unit,
});
const check = (label: string): LabField => ({ type: "checkbox", label });
const table = (label: string, ...columns: string[]): LabField => ({
  type: "table",
  label,
  columns,
});
const choice = (label: string, ...options: string[]): LabField => ({
  type: "single",
  label,
  options,
});
const checks = (label: string, ...options: string[]): LabField => ({
  type: "multiple",
  label,
  options,
});
const sample = note("样品编号、来源与批次");
const device = note("仪器型号、编号与方法版本");
const ambient = [number("环境温度", "°C"), number("相对湿度", "%")];
const review = [
  section("偏差与复核"),
  note("偏离方案的情况及处理依据"),
  check("已核对原始记录和单位"),
  note("记录人 / 复核人"),
];

const presets = [
  outline(
    "对照实验",
    "experiment",
    ["实验目的", "对照组与实验组", "操作步骤"],
    "自变量：\n控制变量：\n测量指标与单位：",
    [
      section("实验设计"),
      sample,
      note("假设与事先判定标准"),
      choice("对照类型", "空白", "阳性", "阴性", "平行对照"),
      note("分组与随机化方法"),
      section("设备与条件"),
      device,
      ...ambient,
      check("已完成校准"),
      section("测量与对比"),
      table(
        "原始读数",
        "样品",
        "组别",
        "重复",
        "时间 (s)",
        "测量值",
        "单位",
        "备注",
      ),
      note("组间差异与不确定度"),
      ...review,
    ],
  ),
  outline(
    "连续观察",
    "observation",
    ["观察对象", "各时间点的现象", "与上次观察的差异"],
    "观察地点：\n观察间隔：\n记录方式：",
    [
      section("观测条件"),
      sample,
      device,
      ...ambient,
      number("采样间隔", "s"),
      section("时间序列"),
      table("观测明细", "时间 (s)", "读数", "单位", "现象", "异常标记"),
      checks("观测事件", "颜色变化", "相变", "漂移", "中断"),
      note("起止条件和中断原因"),
      check("已核实时间戳"),
    ],
  ),
  outline(
    "实验复盘",
    "discussion",
    ["原先的预期", "实际偏差", "可能原因与证据", "下次调整"],
    "",
    [
      section("复盘范围"),
      note("原始记录与问题"),
      choice("预期是否得到支持", "支持", "部分支持", "不支持", "证据不足"),
      table("证据对照", "预测", "实测", "偏差", "可能解释"),
      checks("影响因素", "样品", "方法", "设备", "环境", "数据处理"),
      note("替代解释与可证伪预测"),
      note("下一轮验证方案"),
    ],
  ),
  outline(
    "参数筛选",
    "experiment",
    ["筛选目标与判定标准", "参数组合与试验顺序", "候选组合与取舍依据"],
    "参数与取值范围：\n固定条件：\n评价指标与单位：",
    [
      section("筛选设计"),
      sample,
      note("固定条件与排除规则"),
      table("因子水平", "因子", "单位", "下限", "中心", "上限"),
      section("试验矩阵"),
      table(
        "参数组合与响应",
        "顺序",
        "组合编号",
        "参数 A",
        "参数 B",
        "响应",
        "单位",
        "是否达标",
      ),
      note("交互作用与候选区间"),
      check("已做最优条件复测"),
    ],
  ),
  outline(
    "重复性验证",
    "experiment",
    ["待验证的结论", "各次独立重复的步骤与读数", "偏差范围与一致性判断"],
    "参考记录：\n重复次数：\n允许偏差：",
    [
      section("验证方案"),
      sample,
      device,
      choice("重复类型", "独立重复", "技术重复", "跨批次"),
      number("预设容许偏差", "%"),
      table("独立读数", "样品", "批次", "重复", "实测值", "单位", "偏差 (%)"),
      section("统计结果"),
      number("有效样本数", "个"),
      number("相对标准偏差", "%"),
      note("平均值、标准差与区间"),
      choice("一致性判断", "通过", "不通过", "待复核"),
      ...review,
    ],
  ),
  outline(
    "异常排查",
    "observation",
    ["异常现象与影响范围", "复现步骤", "逐项排查与证据", "修正后的复测"],
    "首次出现时间：\n设备与版本：\n最近变更：",
    [
      section("事件登记"),
      sample,
      device,
      checks("异常类型", "离群值", "漂移", "污染", "设备报警", "环境偏离"),
      note("首个异常时间点与影响范围"),
      table("排查记录", "时间", "检查项", "原始值", "复测值", "单位", "处理"),
      choice("原值处置", "保留", "隔离待定", "排除并保留原始值"),
      note("处置判据与复测编号"),
      check("原始数据已保留"),
    ],
  ),
  outline(
    "数据分析",
    "discussion",
    ["分析问题", "数据清洗与排除依据", "分析方法与图表", "结论与局限"],
    "数据来源与版本：\n样本范围：\n分析脚本与参数：",
    [
      section("可复现分析"),
      note("输入文件、版本与路径"),
      note("脚本、环境与随机种子"),
      table("纳入与排除", "样本", "原值", "是否纳入", "理由"),
      section("统计与解释"),
      note("计算公式与适用前提"),
      table("结果汇总", "组别", "n", "均值", "标准差", "单位", "区间"),
      note("敏感性分析与局限"),
      check("已独立复算"),
    ],
  ),
  outline(
    "文献复现",
    "experiment",
    ["原文结论与复现目标", "实验步骤及与原文的差异", "结果对照与差异解释"],
    "论文题名或 DOI：\n目标图表：\n材料与设备：",
    [
      section("证据来源"),
      note("论文、页码与图表编号"),
      note("关键假设与目标指标"),
      section("复现条件"),
      sample,
      device,
      table("原文与实测对照", "项目", "单位", "原文", "本次", "偏差", "说明"),
      choice("复现判断", "一致", "部分一致", "未复现", "无法判断"),
      note("方法差异与限制"),
      check("已核对原文和补充材料"),
    ],
  ),
  outline(
    "仪器校准",
    "experiment",
    ["校准依据", "零点与量程检查", "拟合和验收"],
    "环境与预热时间：",
    [
      section("校准信息"),
      device,
      { type: "date", label: "校准日期" },
      note("标准物质、证书号及溯源信息"),
      ...ambient,
      table("校准点", "标准值", "测量值", "单位", "偏差", "允许偏差"),
      note("校准方程与不确定度"),
      choice("放行状态", "通过", "限用", "停用"),
      check("已记录校准结果"),
    ],
  ),
  outline(
    "样品制备",
    "experiment",
    ["制备目的", "制备流程", "表征与保存"],
    "工艺条件：",
    [
      section("物料登记"),
      sample,
      table("物料清单", "名称", "批次", "纯度", "目标用量", "实际用量", "单位"),
      section("过程控制"),
      table("步骤记录", "时间", "操作", "温度 (°C)", "时长 (min)", "现象"),
      number("产率", "%"),
      note("成品编号、保存条件及位置"),
      check("标签已核对"),
      ...review,
    ],
  ),
  outline(
    "动力学测量",
    "experiment",
    ["待测过程和假设", "起始时刻的定义", "模型拟合与残差"],
    "采集方式与时间窗口：",
    [
      section("实验设置"),
      sample,
      device,
      ...ambient,
      number("采样周期", "s"),
      check("已同步时钟"),
      table("时间序列", "样品", "重复", "时间 (s)", "实测值", "单位", "状态"),
      note("拟合区间与模型"),
      table("估计结果", "参数", "估计值", "单位", "标准误", "区间"),
      ...review,
    ],
  ),
  outline(
    "实验方案",
    "discussion",
    ["科学问题与假设", "主要终点", "执行计划"],
    "仪器与资源：",
    [
      section("研究设计"),
      note("主要假设与替代解释"),
      table("变量定义", "因素", "角色", "取值", "单位", "测量方法"),
      note("抽样、分组和独立重复依据"),
      section("预设规则"),
      note("纳入、排除和复测规则"),
      note("统计方法与判定阈值"),
      check("已锁定分析方案"),
      { type: "date", label: "计划执行日期" },
    ],
  ),
];

function hasBody({ body }: RecordContent) {
  return JSON.stringify(body) !== JSON.stringify(emptyDocument);
}

function appendContent(current: RecordContent, template: Template) {
  const next = recordContent(current);
  next.fields = [...next.fields, ...(template.fields ?? [])];
  if (hasBody(template)) {
    next.body = hasBody(current)
      ? {
          type: "doc",
          content: [
            ...(current.body.content || []),
            ...(template.body.content || []),
          ],
        }
      : template.body;
  }
  for (const [key] of sections) {
    next[key] = [current[key], template[key]].filter(Boolean).join("\n");
  }
  return next;
}

export function TemplateActions({
  value,
  projectName,
  disabled,
  onApply,
}: {
  value: Draft;
  projectName: string;
  disabled: boolean;
  onApply: (content: RecordContent) => void;
}) {
  const [dialog, setDialog] = useState<"pick" | "save" | "design">();
  const [copy, setCopy] = useState<LabField[]>();
  const { message, modal } = App.useApp();
  const close = () => setDialog(undefined);
  const populated =
    !!value.fields.length ||
    sections.some(([key]) => value[key]) ||
    hasBody(value);
  async function apply(template: Template, append = false) {
    if (
      !append &&
      (populated ||
        (value.kind !== "experiment" && value.kind !== template.kind))
    ) {
      const confirmed = await modal.confirm({
        title: "替换当前内容？",
        content:
          "将替换记录类型、正文和全部实验信息。标题、日期和所属课题会保留。",
        okText: "确认替换",
        cancelText: "取消",
      });
      if (!confirmed) return;
    }
    const next = append
      ? appendContent(value, template)
      : recordContent(template);
    if (next.fields.length > 100) {
      message.warning("追加后超过 100 个字段，请先移除不需要的字段。");
      return;
    }
    const tooLong = sections.find(([key]) => next[key].length > 30000);
    if (tooLong) {
      message.warning(`「${tooLong[1]}」超过 30000 字，请精简后重试。`);
      return;
    }
    onApply(structuredClone(next));
    close();
  }
  return (
    <div className="template-actions">
      <Button
        size="small"
        icon={<LayoutTemplate size={14} />}
        disabled={disabled}
        onClick={() => setDialog("pick")}
      >
        选择模板
      </Button>
      <Button
        size="small"
        icon={<Blocks size={14} />}
        disabled={disabled}
        onClick={() => setDialog("design")}
      >
        设计模板
      </Button>
      <Button
        size="small"
        type="text"
        icon={<BookmarkPlus size={14} />}
        disabled={disabled}
        onClick={() =>
          populated
            ? setDialog("save")
            : message.info("请先在正文或实验信息中写下要复用的内容。")
        }
      >
        存为模板
      </Button>
      {dialog === "design" && (
        <FieldDesigner
          record={value}
          close={close}
          apply={(fields) => {
            onApply({ ...recordContent(value), fields });
            close();
          }}
          save={setCopy}
        />
      )}
      {(dialog === "save" || copy) && (
        <SaveTemplate
          value={copy ? { ...value, fields: copy } : value}
          cancel={() => (copy ? setCopy(undefined) : close())}
          close={() => {
            setCopy(undefined);
            close();
          }}
        />
      )}
      {dialog === "pick" && (
        <TemplatePicker
          apply={apply}
          close={close}
          canAppend={populated}
          draft={value}
          projectName={projectName}
        />
      )}
    </div>
  );
}

function SaveTemplate({
  value,
  close,
  cancel,
}: {
  value: RecordContent;
  cancel: () => void;
  close: () => void;
}) {
  const [name, setName] = useState("");
  const [scope, setScope] = useState(
    firstAnswer(value.fields) ? "fields" : "outline",
  );
  const payload = recordContent(value);
  if (scope !== "all") payload.fields = emptyFields(value.fields);
  if (scope === "fields") {
    payload.body = emptyDocument;
    for (const [key] of sections) payload[key] = "";
  }
  const bad = invalidNumber(payload.fields);
  const [requestId] = useState(() => crypto.randomUUID());
  const client = useQueryClient();
  const { message } = App.useApp();
  const save = useMutation({
    networkMode: "always",
    mutationFn: () =>
      write<Template>(path, "POST", {
        ...payload,
        name: name.trim(),
        request_id: requestId,
      }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: [path] });
      message.success("已保存到我的模板");
      close();
    },
  });
  return (
    <Modal
      open
      title="存为模板"
      okText="保存模板"
      cancelText="取消"
      okButtonProps={{ disabled: !name.trim() || !!bad }}
      confirmLoading={save.isPending}
      onOk={() => save.mutate()}
      onCancel={() => !save.isPending && cancel()}
    >
      <p className="modal-intro">
        保存后可跨课题复用。标题、记录日期、所属课题和前序关系不会带入新记录。
      </p>
      {save.error && (
        <Alert
          type="error"
          showIcon
          message={save.error.message}
          className="form-alert"
        />
      )}
      <Input
        autoFocus
        aria-label="模板名称"
        placeholder="模板名称"
        maxLength={80}
        disabled={save.isPending}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onPressEnter={() =>
          name.trim() && !bad && !save.isPending && save.mutate()
        }
      />
      {!!value.fields.length && (
        <Radio.Group
          className="template-scope"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          disabled={save.isPending}
        >
          <Radio value="fields">仅空白字段、选项、单位和表头</Radio>
          <Radio value="outline">保留正文与实验信息，清空自定义字段读数</Radio>
          <Radio value="all">保留全部内容，包括本次读数和选择</Radio>
        </Radio.Group>
      )}
      {bad && (
        <Alert type="error" message={"请先修正「" + bad.label + "」中的数值"} />
      )}
    </Modal>
  );
}

export function TemplatePicker({
  apply,
  close,
  canAppend,
  draft,
  projectName,
}: {
  apply: (template: Template, append?: boolean) => void;
  close: () => void;
  canAppend: boolean;
  draft: Draft;
  projectName: string;
}) {
  const [selectedId, setSelectedId] = useState(presets[0].id);
  const client = useQueryClient();
  const { modal, message } = App.useApp();
  const mine = useQuery({
    queryKey: [path],
    networkMode: "always",
    queryFn: () => api<Template[]>(path),
  });
  const custom = mine.data?.find((item) => item.id === selectedId);
  const selected =
    custom ?? presets.find((item) => item.id === selectedId) ?? presets[0];

  function remove(template: Template) {
    modal.confirm({
      title: "删除模板？",
      content: "删除「" + template.name + "」不会影响已使用它的记录。",
      okText: "确认删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      async onOk() {
        try {
          await api(path + "/" + template.id, { method: "DELETE" });
          setSelectedId(presets[0].id);
          client.invalidateQueries({ queryKey: [path] });
          message.success("模板已删除");
        } catch (error) {
          message.error(error instanceof Error ? error.message : "删除失败");
        }
      },
    });
  }

  function choice(item: Template) {
    const active = item.id === selected.id;
    return (
      <button
        type="button"
        key={item.id}
        aria-pressed={active}
        onClick={() => setSelectedId(item.id)}
      >
        <FileText size={15} />
        <span>{item.name}</span>
        {active && <Check size={15} />}
      </button>
    );
  }
  return (
    <Modal
      open
      centered
      className="template-dialog"
      title="选择模板"
      width={960}
      onCancel={close}
      footer={
        <>
          <Button onClick={close}>取消</Button>
          {canAppend && (
            <Button onClick={() => apply(selected)}>替换内容</Button>
          )}
          <Button
            type="primary"
            icon={canAppend ? <Plus size={16} /> : <Check size={16} />}
            onClick={() => apply(selected, canAppend)}
          >
            {canAppend ? "追加模板" : "应用模板"}
          </Button>
        </>
      }
    >
      <p className="modal-intro">
        {canAppend
          ? "追加会保留原有内容和记录类型，将模板补到正文及各项实验信息末尾。"
          : "先预览，再应用到编辑器。标题、日期和所属课题保持不变。"}
      </p>
      <div className="template-picker">
        <div className="template-list">
          <h3>内置模板</h3>
          <div className="template-presets" role="group" aria-label="内置模板">
            {presets.map(choice)}
          </div>
          <h3>我的模板</h3>
          {mine.isPending ? (
            <Spin size="small" />
          ) : mine.isError ? (
            <Failure error={mine.error} retry={mine.refetch} />
          ) : mine.data.length ? (
            mine.data.map(choice)
          ) : (
            <p>
              点击“设计模板”自由组合字段，也可以改用内置模板并另存为自己的版本。
            </p>
          )}
        </div>
        <div
          className="template-preview"
          key={selected.id}
          tabIndex={0}
          role="region"
          aria-label="模板预览"
        >
          <article className="template-sheet">
            <header>
              <span>
                <NotebookPen size={16} />
                模板预览
              </span>
              {custom && (
                <Button
                  type="text"
                  danger
                  size="small"
                  icon={<Trash2 size={13} />}
                  onClick={() => remove(custom)}
                >
                  删除模板
                </Button>
              )}
            </header>
            <h2>{selected.name}</h2>
            {draft.title.trim() && (
              <p className="template-title">记录标题 · {draft.title}</p>
            )}
            <div className="template-meta">
              <span>
                <LayoutTemplate size={14} />
                {kinds.find((kind) => kind.value === selected.kind)?.label}
              </span>
              <span>
                <CalendarDays size={14} />
                {draft.experiment_date || "日期待填"}
              </span>
              <span>
                <FolderOpen size={14} />
                {projectName}
              </span>
            </div>
            <div className="template-fields">
              <ContentPreview value={selected} template />
            </div>
          </article>
        </div>
      </div>
    </Modal>
  );
}
