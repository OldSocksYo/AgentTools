import { useEffect, useState } from "react";
import type { AgentScan, LibrarySkillRow } from "./types";

type Props = {
  row: LibrarySkillRow;
  agents: AgentScan[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (agentIds: string[]) => void;
};

export default function LibraryInstallDialog({
  row,
  agents,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const candidates = agents.filter(
    (agent) =>
      row.agentStatuses[agent.id] === "notInstalled" &&
      agent.slots.some((slot) => slot.writable),
  );
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const agent of candidates) {
      next[agent.id] = true;
    }
    setPicked(next);
  }, [row.name, agents]);

  const selectedIds = Object.entries(picked)
    .filter(([, on]) => on)
    .map(([id]) => id);

  return (
    <div className="modal-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-install-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="library-install-title" className="modal-title">
          安装 {row.name}
        </h3>
        <p className="modal-lead">勾选要安装到的 Agent（仅列出未安装且可写的）。</p>
        {candidates.length === 0 ? (
          <p className="empty">没有可安装的目标 Agent。</p>
        ) : (
          <ul className="agent-check-list">
            {candidates.map((agent) => (
              <li key={agent.id}>
                <label className="agent-check">
                  <input
                    type="checkbox"
                    checked={picked[agent.id] ?? false}
                    onChange={(event) =>
                      setPicked((prev) => ({
                        ...prev,
                        [agent.id]: event.target.checked,
                      }))
                    }
                  />
                  <span>{agent.displayName}</span>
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
            {busy ? "安装中…" : "安装"}
          </button>
        </div>
      </div>
    </div>
  );
}
