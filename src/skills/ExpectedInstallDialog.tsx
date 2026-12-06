import { useEffect, useState } from "react";
import type { AgentScan, LibrarySkillRow } from "./types";

type Props = {
  row: LibrarySkillRow;
  agents: AgentScan[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (agentIds: string[], machinesText: string) => void;
};

export default function ExpectedInstallDialog({
  row,
  agents,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [machinesText, setMachinesText] = useState("");

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const agent of agents) {
      next[agent.id] = row.expectedAgents.includes(agent.id);
    }
    setPicked(next);
    setMachinesText(row.expectedMachines.join(", "));
  }, [row, agents]);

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
        aria-labelledby="expected-install-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="expected-install-title" className="modal-title">
          安装目标 · {row.name}
        </h3>
        <p className="modal-lead">
          勾选希望安装到哪些 Agent；机器名可选。不含绝对路径。机器名留空表示每台登记了该 Agent 的电脑都算。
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
