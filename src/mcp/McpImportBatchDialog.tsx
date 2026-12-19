import { useMemo, useState } from "react";
import CheckboxPickDialog from "../ui/CheckboxPickDialog";
import InstallScopeField, {
  machinesForScope,
  type InstallScope,
} from "../ui/InstallScopeField";
import type { McpClientScan } from "./types";

type Props = {
  serverNames: string[];
  clients: McpClientScan[];
  defaultClientId: string | null;
  busy: boolean;
  machineName: string;
  onCancel: () => void;
  onConfirm: (clientIds: string[], machines: string[]) => void;
};

export default function McpImportBatchDialog({
  serverNames,
  clients,
  defaultClientId,
  busy,
  machineName,
  onCancel,
  onConfirm,
}: Props) {
  const [scope, setScope] = useState<InstallScope>("all");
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
      title="保存到 MCP 库"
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
      onConfirm={(ids) => onConfirm(ids, machinesForScope(scope, machineName))}
      extra={
        <InstallScopeField
          value={scope}
          onChange={setScope}
          machineReady={machineName.trim().length > 0}
        />
      }
      confirmLabel="保存到 MCP 库"
      busyLabel="处理中…"
      requireSelection
    />
  );
}
