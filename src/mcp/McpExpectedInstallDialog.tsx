import { useEffect, useMemo, useState } from "react";
import CheckboxPickDialog from "../ui/CheckboxPickDialog";
import type { McpClientScan, McpLibraryRow } from "./types";

type Props = {
  row: McpLibraryRow;
  clients: McpClientScan[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (clientIds: string[], machinesText: string) => void;
};

export default function McpExpectedInstallDialog({
  row,
  clients,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [machinesText, setMachinesText] = useState("");
  const items = useMemo(
    () => clients.map((client) => ({ id: client.id, label: client.displayName })),
    [clients],
  );

  useEffect(() => {
    setMachinesText(row.expectedMachines.join(", "));
  }, [row]);

  return (
    <CheckboxPickDialog
      titleId="mcp-expected-title"
      title={`安装目标 · ${row.name}`}
      lead="勾选希望安装到哪些客户端；机器名可选。"
      items={items}
      emptyText="还没有已登记客户端。"
      resetKey={row}
      defaultSelectedIds={row.expectedAgents}
      busy={busy}
      onCancel={onCancel}
      onConfirm={(ids) => onConfirm(ids, machinesText)}
      confirmLabel="保存"
      busyLabel="保存中…"
      extra={
        <label className="machines-field">
          机器名（可选，逗号分隔）
          <input
            value={machinesText}
            onChange={(event) => setMachinesText(event.target.value)}
            placeholder="留空 = 所有机器"
          />
        </label>
      }
    />
  );
}
