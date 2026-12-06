import { useEffect, useState } from "react";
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
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const client of clients) {
      next[client.id] = client.id === defaultClientId;
    }
    setPicked(next);
  }, [clients, defaultClientId, serverNames]);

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
        aria-labelledby="mcp-import-batch-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="mcp-import-batch-title" className="modal-title">
          批量收入库
        </h3>
        <p className="modal-lead">
          将 {serverNames.length} 个「只在本机」MCP 写入库正文，并勾选期望安装到哪些客户端（当前客户端默认勾上）。密钥留在本机凭据。
        </p>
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
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || selectedIds.length === 0}
            onClick={() => onConfirm(selectedIds)}
          >
            {busy ? "处理中…" : "收入库"}
          </button>
        </div>
      </div>
    </div>
  );
}
