import { useEffect, useState } from "react";
import type { AgentScan } from "./types";

type Props = {
  skillNames: string[];
  agents: AgentScan[];
  defaultAgentId: string | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (agentIds: string[]) => void;
};

export default function ImportBatchDialog({
  skillNames,
  agents,
  defaultAgentId,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const agent of agents) {
      next[agent.id] = agent.id === defaultAgentId;
    }
    setPicked(next);
  }, [agents, defaultAgentId, skillNames]);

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
        aria-labelledby="import-batch-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="import-batch-title" className="modal-title">
          批量收入库
        </h3>
        <p className="modal-lead">
          将 {skillNames.length} 个「只在本机」skill 写入技能库，并勾选期望安装到哪些
          Agent（当前 Agent 默认勾上）。
        </p>
        {agents.length === 0 ? (
          <p className="empty">还没有已登记 Agent。</p>
        ) : (
          <ul className="agent-check-list">
            {agents.map((agent) => (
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
            {busy ? "处理中…" : "收入库"}
          </button>
        </div>
      </div>
    </div>
  );
}
