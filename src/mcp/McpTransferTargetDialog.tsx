import { useMemo } from "react";
import CheckboxPickDialog from "../ui/CheckboxPickDialog";
import type { OtherMcpTarget } from "./types";

type Props = {
  mode: "copy" | "migrate";
  serverNames: string[];
  targets: OtherMcpTarget[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (targetClientIds: string[]) => void;
};

export default function McpTransferTargetDialog({
  mode,
  serverNames,
  targets,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const items = useMemo(
    () =>
      targets.map((target) => ({
        id: target.client.id,
        label: target.client.displayName,
      })),
    [targets],
  );
  const defaultSelectedIds = useMemo(
    () => (targets.length === 1 ? [targets[0].client.id] : []),
    [targets],
  );

  return (
    <CheckboxPickDialog
      titleId="mcp-transfer-title"
      title={mode === "copy" ? "复制到" : "迁移到"}
      lead={`已选 ${serverNames.length} 个 MCP。勾选目标客户端（可多选）。`}
      items={items}
      emptyText="没有可写入的其他客户端。"
      resetKey={`${mode}:${serverNames.join("\0")}`}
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
