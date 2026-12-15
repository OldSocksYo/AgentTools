import { useMemo } from "react";
import CheckboxPickDialog from "../ui/CheckboxPickDialog";
import type { McpClientScan } from "./types";

type Props = {
  serverNames: string[];
  clients: McpClientScan[];
  defaultClientId: string | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (clientIds: string[]) => void;
};

export default function McpImportBatchDialog({
  serverNames,
  clients,
  defaultClientId,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const items = useMemo(
    () => clients.map((client) => ({ id: client.id, label: client.displayName })),
    [clients],
  );
  const defaultSelectedIds = useMemo(
    () => (defaultClientId ? [defaultClientId] : []),
    [defaultClientId],
  );

  return (
    <CheckboxPickDialog
      titleId="mcp-import-batch-title"
      title="批量收入库"
      lead={
        <>
          收入库会把 {serverNames.length}{" "}
          个「未入库」MCP 写入库，并勾选安装目标客户端（当前客户端默认勾上）。密钥留在本机凭据。
        </>
      }
      items={items}
      emptyText="还没有已登记客户端。"
      resetKey={serverNames}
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
