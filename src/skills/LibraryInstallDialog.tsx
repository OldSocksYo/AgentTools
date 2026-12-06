import { useEffect, useMemo, useState } from "react";
import { writableNotInstalledSlots } from "./library";
import type { AgentScan, LibrarySkillRow } from "./types";

type Props = {
  row: LibrarySkillRow;
  agents: AgentScan[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (slotPaths: string[]) => void;
};

export default function LibraryInstallDialog({
  row,
  agents,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const candidates = useMemo(
    () => writableNotInstalledSlots(agents, row.name),
    [agents, row.name],
  );
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const candidate of candidates) {
      next[candidate.slotPath] = true;
    }
    setPicked(next);
  }, [row.name, candidates]);

  const selectedPaths = Object.entries(picked)
    .filter(([, on]) => on)
    .map(([path]) => path);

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
        aria-labelledby="library-install-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="library-install-title" className="modal-title">
          安装 {row.name}
        </h3>
        <p className="modal-lead">勾选要安装到的槽位（仅列出未安装且可写的）。</p>
        {candidates.length === 0 ? (
          <p className="empty">没有可安装的目标槽位。</p>
        ) : (
          <ul className="agent-check-list">
            {candidates.map((candidate) => (
              <li key={candidate.slotPath}>
                <label className="agent-check">
                  <input
                    type="checkbox"
                    checked={picked[candidate.slotPath] ?? false}
                    onChange={(event) =>
                      setPicked((prev) => ({
                        ...prev,
                        [candidate.slotPath]: event.target.checked,
                      }))
                    }
                  />
                  <span>
                    {candidate.displayName}
                    <span className="registered-agent-path"> · {candidate.slotPath}</span>
                  </span>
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
            disabled={busy || selectedPaths.length === 0}
            onClick={() => onConfirm(selectedPaths)}
          >
            {busy ? "安装中…" : "安装"}
          </button>
        </div>
      </div>
    </div>
  );
}
