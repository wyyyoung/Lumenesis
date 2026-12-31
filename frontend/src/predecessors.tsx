import { Select } from "antd";
import { GitMerge } from "lucide-react";
import { useInsights } from "./insights-api";
import { Failure } from "./components";

export function Predecessors({
  projectId,
  recordId,
  value,
  disabled,
  onChange,
}: {
  projectId: string;
  recordId?: string;
  value: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  const result = useInsights(projectId);
  if (result.isError)
    return <Failure error={result.error} retry={result.refetch} />;
  const records = result.data?.items ?? [];
  const excluded = new Set([recordId]);
  if (recordId) {
    // An existing descendant cannot also supply evidence to its ancestor.
    const children = new Map<string, string[]>();
    for (const item of records)
      for (const parent of item.predecessor_ids ?? []) {
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent)!.push(item.record_id);
      }
    for (const id of excluded)
      for (const child of children.get(id!) ?? []) excluded.add(child);
  }
  const options = records
    .filter((row) => !excluded.has(row.record_id))
    .map((row) => ({
      value: row.record_id,
      label: row.title + " · " + row.experiment_date,
    }));
  if (!options.length && !value.length) return null;
  return (
    <div className="lab-predecessors">
      <span>
        <GitMerge size={15} />
        前序记录
      </span>
      <Select
        mode="multiple"
        allowClear
        showSearch
        optionFilterProp="label"
        maxCount={100}
        aria-label="前序记录"
        placeholder="可多选，关联本次实验依据的记录"
        value={value}
        options={options}
        disabled={disabled || result.isPending}
        onChange={onChange}
      />
    </div>
  );
}
