import { useEffect, useState } from "react";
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
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [machinesText, setMachinesText] = useState("");

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const client of clients) {
      next[client.id] = row.expectedAgents.includes(client.id);
    }
    setPicked(next);
    setMachinesText(row.expectedMachines.join(", "));
  }, [row, clients]);

  const selectedIds = Object.entries(picked)
    .filter(([, on]) => on)
    .map(([id]) => id);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={busy ? undefined : onCancel}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-expected-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="mcp-expected-title" className="modal-title">
          期望安装 · {row.name}
        </h3>
        <p className="modal-lead">勾选期望安装到哪些客户端；机器名可选。</p>
        {clients.length === 0 ? (
          <p className="empty">还没有已登记客户端。</p>
        ) : (
          <ul className="agent-check-list">
            {clients.map((client) => (
              <li key={client.id}>
                <label className="agent-check">
                  <input
                    type="checkbox"
                    checked={picked[client.id] ?? false}
                    onChange={(event) =>
                      setPicked((prev) => ({
                        ...prev,
                        [client.id]: event.target.checked,
                      }))
                    }
                  />
                  <span>{client.displayName}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <label className="machines-field">
          机器名（可选，逗号分隔）
          <input
            value={machinesText}
            onChange={(event) => setMachinesText(event.target.value)}
            placeholder="留空 = 所有机器"
          />
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => onConfirm(selectedIds, machinesText)}
          >
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </div>
    </div>
  );
}
