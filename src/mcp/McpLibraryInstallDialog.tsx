import { useEffect, useState } from "react";
import { partitionLibraryInstallRows } from "./libraryInstall";
import type { McpClientScan, McpLibraryRow } from "./types";

type Props = {
  rows: McpLibraryRow[];
  clients: McpClientScan[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (clientIds: string[]) => void;
};

export default function McpLibraryInstallDialog({
  rows,
  clients,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const candidates = clients.filter(
    (client) =>
      client.writable &&
      rows.some((row) => row.clientStatuses[client.id] === "notInstalled"),
  );
  const title =
    rows.length === 1 ? `安装 ${rows[0]?.name ?? ""}` : `安装 ${rows.length} 个 MCP`;
  const { installable, blocked } = partitionLibraryInstallRows(rows);
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const client of candidates) {
      next[client.id] = true;
    }
    setPicked(next);
  }, [rows, clients]);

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
        aria-labelledby="mcp-library-install-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="mcp-library-install-title" className="modal-title">
          {title}
        </h3>
        <p className="modal-lead">勾选要安装到的客户端（仅列出未安装且可写的）。</p>
        {blocked.length > 0 ? (
          <p className="modal-lead">
            这些 MCP 还缺本机密钥，不能安装：
            {blocked.map((row) => row.name).join("、")}
            。先在详情里填写密钥。
            {installable.length > 0
              ? ` 其余 ${installable.length} 个可以继续安装。`
              : ""}
          </p>
        ) : null}
        {candidates.length === 0 ? (
          <p className="empty">没有可安装的目标客户端。</p>
        ) : (
          <ul className="agent-check-list">
            {candidates.map((client) => (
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
            disabled={busy || selectedIds.length === 0 || installable.length === 0}
            onClick={() => onConfirm(selectedIds)}
          >
            {busy ? "安装中…" : "安装"}
          </button>
        </div>
      </div>
    </div>
  );
}
