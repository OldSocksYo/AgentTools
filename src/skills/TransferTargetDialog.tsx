import { useMemo } from "react";
import CheckboxPickDialog from "../ui/CheckboxPickDialog";
import type { OtherAgentTarget } from "./types";

type Props = {
  mode: "copy" | "migrate";
  skillNames: string[];
  targets: OtherAgentTarget[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (targetAgentIds: string[]) => void;
};

export default function TransferTargetDialog({
  mode,
  skillNames,
  targets,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const items = useMemo(
    () =>
      targets.map((target) => ({
        id: target.agent.id,
        label: target.agent.displayName,
      })),
    [targets],
  );
  const defaultSelectedIds = useMemo(
    () => (targets.length === 1 ? [targets[0].agent.id] : []),
    [targets],
  );

  return (
    <CheckboxPickDialog
      titleId="transfer-target-title"
      title={mode === "copy" ? "复制到" : "迁移到"}
      lead={`已选 ${skillNames.length} 个 skill。勾选目标 Agent（可多选）。`}
      items={items}
      emptyText="没有可写入的其他 Agent。"
      resetKey={`${mode}:${skillNames.join("\0")}`}
      defaultSelectedIds={defaultSelectedIds}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
      confirmLabel="确定"
      busyLabel="处理中…"
      requireSelection
    />
  );
}
