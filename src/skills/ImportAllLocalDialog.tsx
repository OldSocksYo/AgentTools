import { useState } from "react";
import InstallScopeField, {
  machinesForScope,
  type InstallScope,
} from "../ui/InstallScopeField";
import type { ImportAllLocalPreview } from "./types";

type Props = {
  preview: ImportAllLocalPreview;
  busy: boolean;
  machineName: string;
  onCancel: () => void;
  onConfirm: (machines: string[]) => void;
};

export default function ImportAllLocalDialog({
  preview,
  busy,
  machineName,
  onCancel,
  onConfirm,
}: Props) {
  const [scope, setScope] = useState<InstallScope>("all");
  const sample = preview.toImport.slice(0, 12);
  const more = preview.toImport.length - sample.length;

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
        aria-labelledby="import-all-local-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="import-all-local-title" className="modal-title">
          收入库（全部未入库）
        </h3>
        <p className="modal-lead">
          把各 Agent 里「未入库」的 skill 写入技能库。npx 安装和已忽略的不在这里。库中已有的同名项会跳过，不会覆盖。
        </p>
        <p className="hint">
          待收入 {preview.toImport.length} 个
          {preview.skippedInLibrary.length > 0
            ? `，跳过已在库中 ${preview.skippedInLibrary.length} 个`
            : ""}
          。同名多份时优先从通用 Agent 复制。
        </p>
        {preview.toImport.length > 0 ? (
          <ul className="delete-warnings" style={{ color: "inherit" }}>
            {sample.map((item) => (
              <li key={item.skillName}>
                {item.skillName}
                <span className="hint">
                  {" "}
                  · 来源 {item.sourceAgentDisplayName}
                  {item.presentAgentDisplayNames.length > 1
                    ? `（亦见于 ${item.presentAgentDisplayNames
                        .filter((n) => n !== item.sourceAgentDisplayName)
                        .join("、")}）`
                    : ""}
                </span>
              </li>
            ))}
            {more > 0 ? <li className="hint">…另有 {more} 个</li> : null}
          </ul>
        ) : (
          <p className="hint">没有需要收入的项。</p>
        )}
        <InstallScopeField
          value={scope}
          onChange={setScope}
          machineReady={machineName.trim().length > 0}
        />
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || preview.toImport.length === 0}
            onClick={() => onConfirm(machinesForScope(scope, machineName))}
          >
            {busy ? "收入中…" : "确认收入库"}
          </button>
        </div>
      </div>
    </div>
  );
}
