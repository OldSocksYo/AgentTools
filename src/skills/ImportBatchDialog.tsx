import { useMemo } from "react";
import CheckboxPickDialog from "../ui/CheckboxPickDialog";
import type { AgentScan } from "./types";

type Props = {
  skillNames: string[];
  agents: AgentScan[];
  defaultAgentId: string | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (agentIds: string[]) => void;
};

export default function ImportBatchDialog({
  skillNames,
  agents,
  defaultAgentId,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const items = useMemo(
    () => agents.map((agent) => ({ id: agent.id, label: agent.displayName })),
    [agents],
  );
  const defaultSelectedIds = useMemo(
    () => (defaultAgentId ? [defaultAgentId] : []),
    [defaultAgentId],
  );

  return (
    <CheckboxPickDialog
      titleId="import-batch-title"
      title="批量收入库"
      lead={
        <>
          将 {skillNames.length} 个「未入库」skill 写入技能库，并勾选安装目标 Agent（当前
          Agent 默认勾上）。
        </>
      }
      items={items}
      emptyText="还没有已登记 Agent。"
      resetKey={skillNames}
      defaultSelectedIds={defaultSelectedIds}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
      confirmLabel="收入库"
      busyLabel="处理中…"
      requireSelection
    />
  );
}
