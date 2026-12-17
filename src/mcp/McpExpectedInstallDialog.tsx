import { useEffect, useMemo, useState } from "react";
import CheckboxPickDialog from "../ui/CheckboxPickDialog";
import InstallScopeField, { type InstallScope } from "../ui/InstallScopeField";
import type { McpClientScan, McpLibraryRow } from "./types";

type Props = {
  row: McpLibraryRow;
  clients: McpClientScan[];
  machineName: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (clientIds: string[], machinesText: string) => void;
};

export default function McpExpectedInstallDialog({
  row,
  clients,
  machineName,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [scope, setScope] = useState<InstallScope>("all");
  const items = useMemo(
    () => clients.map((client) => ({ id: client.id, label: client.displayName })),
    [clients],
  );

  useEffect(() => {
    setScope(row.expectedMachines.length > 0 ? "machine" : "all");
  }, [row]);

  return (
    <CheckboxPickDialog
      titleId="mcp-expected-title"
      title={`安装目标 · ${row.name}`}
      lead="勾选希望安装到哪些客户端。安装范围选当前机器后，其他电脑不会把这项算成未安装。"
      items={items}
      emptyText="还没有已登记客户端。"
      resetKey={row}
      defaultSelectedIds={row.expectedAgents}
      busy={busy}
      onCancel={onCancel}
      onConfirm={(ids) => onConfirm(ids, scope === "machine" ? machineName : "")}
      confirmLabel="保存"
      busyLabel="保存中…"
      extra={
        <InstallScopeField
          value={scope}
          onChange={setScope}
          machineReady={machineName.trim().length > 0}
        />
      }
    />
  );
}
