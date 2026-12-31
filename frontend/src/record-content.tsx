import { ChartColumn, FlaskConical, Lightbulb, ListChecks } from "lucide-react";
import type { RecordItem } from "./api";
import { LabFields } from "./lab-fields";
import { RichEditor } from "./components";

export const kinds = [
  { value: "experiment", label: "实验记录" },
  { value: "observation", label: "观察记录" },
  { value: "discussion", label: "讨论与思考" },
  { value: "note", label: "随手记" },
];

export const sections = [
  ["conditions", "实验条件", "记录材料、样品、仪器与关键条件"],
  ["results", "结果与观察", "记录实际读数、现象与异常"],
  ["thoughts", "想法与解释", "写下可能的解释与值得追问的问题"],
  ["next_steps", "下一步", "接下来希望验证什么？"],
] as const;

export type RecordContent = Pick<
  RecordItem,
  | "fields"
  | "kind"
  | "body"
  | "conditions"
  | "results"
  | "thoughts"
  | "next_steps"
>;

export function recordContent(value: RecordContent): RecordContent {
  const { kind, body, conditions, results, thoughts, next_steps } = value;
  return {
    kind,
    body,
    conditions,
    results,
    thoughts,
    next_steps,
    fields: value.fields ?? [],
  };
}

const sectionIcons = {
  conditions: FlaskConical,
  results: ChartColumn,
  thoughts: Lightbulb,
  next_steps: ListChecks,
};

export function ContentPreview({
  value,
  template = false,
}: {
  value: RecordContent;
  template?: boolean;
}) {
  return (
    <>
      <RichEditor value={value.body} readOnly />
      <LabFields fields={value.fields} />
      {sections.map(([key, label, placeholder]) => {
        if (!template && !value[key]) return null;
        const Icon = sectionIcons[key];
        return (
          <section key={key} className={key}>
            <h3>
              <Icon size={16} />
              {label}
            </h3>
            <p className={value[key] ? "long-text" : "template-placeholder"}>
              {value[key] || placeholder}
            </p>
          </section>
        );
      })}
    </>
  );
}
