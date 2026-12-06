import { useEffect, useState } from "react";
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
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const target of targets) {
      next[target.client.id] = targets.length === 1;
    }
    setPicked(next);
  }, [targets, serverNames, mode]);

  const selectedIds = Object.entries(picked)
    .filter(([, on]) => on)
    .map(([id]) => id);

  const title = mode === "copy" ? "复制到" : "迁移到";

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
        aria-labelledby="mcp-transfer-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="mcp-transfer-title" className="modal-title">
          {title}
        </h3>
        <p className="modal-lead">
          已选 {serverNames.length} 个 MCP。勾选目标客户端（可多选）。
        </p>
        {targets.length === 0 ? (
          <p className="empty">没有可写入的其他客户端。</p>
        ) : (
          <ul className="agent-check-list">
            {targets.map((target) => (
              <li key={target.client.id}>
                <label className="agent-check">
                  <input
                    type="checkbox"
                    checked={picked[target.client.id] ?? false}
                    onChange={(event) =>
                      setPicked((prev) => ({
                        ...prev,
                        [target.client.id]: event.target.checked,
                      }))
                    }
                  />
                  <span>{target.client.displayName}</span>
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
            {busy ? "处理中…" : "确定"}
          </button>
        </div>
      </div>
    </div>
  );
}
