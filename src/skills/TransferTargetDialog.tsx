import { useMemo } from "react";
import CheckboxPickDialog from "../ui/CheckboxPickDialog";
import { shortPaths } from "../ui/shortPath";
import type { OtherAgentTarget } from "./types";

type Props = {
  mode: "copy" | "migrate";
  skillNames: string[];
  targets: OtherAgentTarget[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (slotPaths: string[]) => void;
};

export default function TransferTargetDialog({
  mode,
  skillNames,
  targets,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const pathLabels = useMemo(
    () => shortPaths(targets.map((target) => target.slotPath)),
    [targets],
  );
  const items = useMemo(
    () =>
      targets.map((target) => ({
        id: target.slotPath,
        label: `${target.agent.displayName} · ${pathLabels.get(target.slotPath) ?? target.slotPath}`,
        title: target.slotPath,
      })),
    [targets, pathLabels],
  );
  const defaultSelectedIds = useMemo(
    () => (targets.length === 1 ? [targets[0].slotPath] : []),
    [targets],
  );

  return (
    <CheckboxPickDialog
      titleId="transfer-target-title"
      title={mode === "copy" ? "复制到" : "迁移到"}
      lead={`已选 ${skillNames.length} 个 skill。勾选目标目录/槽位（可多选）。`}
      items={items}
      emptyText="没有可写入的其他目录。"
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
