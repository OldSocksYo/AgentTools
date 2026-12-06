import { useEffect, useState } from "react";
import type { OtherAgentTarget } from "./types";

type Props = {
  mode: "copy" | "migrate";
  skillNames: string[];
  targets: OtherAgentTarget[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (targetAgentIds: string[]) => void;
};

export default function TransferTargetDialog({
  mode,
  skillNames,
  targets,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const target of targets) {
      next[target.agent.id] = targets.length === 1;
    }
    setPicked(next);
  }, [targets, skillNames, mode]);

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
        aria-labelledby="transfer-target-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="transfer-target-title" className="modal-title">
          {title}
        </h3>
        <p className="modal-lead">
          已选 {skillNames.length} 个 skill。勾选目标 Agent（可多选）。
        </p>
        {targets.length === 0 ? (
          <p className="empty">没有可写入的其他 Agent。</p>
        ) : (
          <ul className="agent-check-list">
            {targets.map((target) => (
              <li key={target.agent.id}>
                <label className="agent-check">
                  <input
                    type="checkbox"
                    checked={picked[target.agent.id] ?? false}
                    onChange={(event) =>
                      setPicked((prev) => ({
                        ...prev,
                        [target.agent.id]: event.target.checked,
                      }))
                    }
                  />
                  <span>{target.agent.displayName}</span>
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
