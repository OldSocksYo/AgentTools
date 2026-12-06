import type {
  DuplicateGroup,
  PendingDedupe,
  PendingDelete,
  PendingTransfer,
  PendingUpgradeAdopt,
  SkillDiffSides,
} from "./types";

export function DeleteConfirmDialog({
  pendingDelete,
  busy,
  onConfirm,
  onCancel,
  onToggleAlsoDeleteLibrary,
}: {
  pendingDelete: PendingDelete;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onToggleAlsoDeleteLibrary: (checked: boolean) => void;
}) {
  const singleName =
    pendingDelete.skillNames.length === 1 ? pendingDelete.skillNames[0] : null;
  const canAlsoDeleteLibrary =
    singleName !== null && pendingDelete.preview.inLibrary.includes(singleName);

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
        aria-labelledby="skill-delete-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="skill-delete-title" className="modal-title">
          确认删除
        </h3>
        <p className="modal-lead">
          将从当前槽位删除：{pendingDelete.skillNames.join("、")}
        </p>
        {pendingDelete.preview.warnings.length > 0 ? (
          <ul className="delete-warnings">
            {pendingDelete.preview.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : canAlsoDeleteLibrary ? (
          <p className="hint">库里的正文默认保留；若要一并删掉，请勾选下方选项。</p>
        ) : (
          <p className="hint">
            {singleName
              ? "仅删除当前槽位上的这一份；库里没有同名正文。"
              : "仅从当前槽位删除所选 skill；库正文不受影响。"}
          </p>
        )}
        {canAlsoDeleteLibrary ? (
          <label className="also-delete-library">
            <input
              type="checkbox"
              checked={pendingDelete.alsoDeleteLibrary}
              onChange={(event) => onToggleAlsoDeleteLibrary(event.target.checked)}
            />
            同时从库删除
          </label>
        ) : null}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "删除中…" : "确认删除"}
          </button>
        </div>
      </div>
    </div>
  );
}

function writableLocations(group: DuplicateGroup) {
  return group.locations.filter((loc) => loc.writable);
}

export function DedupeConfirmDialog({
  pending,
  busy,
  onChangeKeep,
  onConfirm,
  onCancel,
}: {
  pending: PendingDedupe;
  busy: boolean;
  onChangeKeep: (skillName: string, slotPath: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const canKeepAllGeneral = pending.groups.every((group) =>
    writableLocations(group).some((loc) => loc.agentId === "general"),
  );

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={busy ? undefined : onCancel}
    >
      <div
        className="modal-card modal-card-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="skill-dedupe-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="skill-dedupe-title" className="modal-title">
          去重清理
        </h3>
        <p className="modal-lead">
          为每个重复 skill 选择要保留的 Agent（默认优先「通用 Agent」）；其它可写槽位上的同名副本会被删除。
        </p>
        {canKeepAllGeneral ? (
          <div className="modal-actions" style={{ marginTop: 0, marginBottom: "0.75rem" }}>
            <button
              type="button"
              className="btn compact"
              disabled={busy}
              onClick={() => {
                for (const group of pending.groups) {
                  const general = writableLocations(group).find(
                    (loc) => loc.agentId === "general",
                  );
                  if (general) {
                    onChangeKeep(group.key, general.slotPath);
                  }
                }
              }}
            >
              全部保留通用 Agent
            </button>
          </div>
        ) : null}
        <ul className="dedupe-keep-list">
          {pending.groups.map((group) => {
            const options = writableLocations(group);
            const selected =
              pending.keepBySkill[group.key] ?? options[0]?.slotPath ?? "";
            return (
              <li key={group.key} className="dedupe-keep-item">
                <div className="dedupe-keep-name">{group.key}</div>
                <div className="dedupe-keep-options" role="radiogroup" aria-label={`保留 ${group.key}`}>
                  {options.map((loc) => (
                    <label key={loc.slotPath} className="dedupe-keep-option">
                      <input
                        type="radio"
                        name={`keep-${group.key}`}
                        checked={selected === loc.slotPath}
                        disabled={busy}
                        onChange={() => onChangeKeep(group.key, loc.slotPath)}
                      />
                      <span>
                        {loc.agentDisplayName}
                        {loc.agentId === "general" ? "（推荐）" : ""}
                      </span>
                    </label>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
        {pending.preview.remove.length > 0 ? (
          <ul className="delete-warnings">
            {pending.preview.remove.map((rem) => (
              <li key={`${rem.slotPath}|${rem.skillName}`}>
                将删除「{rem.skillName}」· {rem.slotPath}
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">没有需要删除的槽位副本。</p>
        )}
        {pending.preview.warnings.length > 0 ? (
          <ul className="cli-warnings">
            {pending.preview.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : null}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || pending.preview.remove.length === 0}
            onClick={onConfirm}
          >
            {busy ? "清理中…" : "确认清理"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function UpgradeAdoptDialog({
  pending,
  busy,
  onConfirm,
  onSkip,
}: {
  pending: PendingUpgradeAdopt;
  busy: boolean;
  onConfirm: () => void;
  onSkip: () => void;
}) {
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={busy ? undefined : onSkip}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="skill-upgrade-adopt-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="skill-upgrade-adopt-title" className="modal-title">
          升级完成
        </h3>
        <p className="modal-lead">
          库中也有同名正文：{pending.skillNames.join("、")}。是否把槽位上的新版本采纳进库？
        </p>
        <p className="hint">选择「保持库不动」则只保留槽位升级结果，库正文不变。</p>
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onSkip}>
            保持库不动
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "处理中…" : "采纳进库"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function TransferOverwriteDialog({
  pendingTransfer,
  busy,
  copyDiffSkill,
  onSelectCopyDiffSkill,
  copyDiffFiles,
  copyDiffPath,
  copyDiffSides,
  onOpenCopyDiffFile,
  onConfirm,
  onCancel,
}: {
  pendingTransfer: PendingTransfer;
  busy: boolean;
  copyDiffSkill: string | null;
  onSelectCopyDiffSkill: (name: string) => void;
  copyDiffFiles: string[];
  copyDiffPath: string | null;
  copyDiffSides: SkillDiffSides | null;
  onOpenCopyDiffFile: (path: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={busy ? undefined : onCancel}
    >
      <div
        className="modal-card modal-card-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="skill-transfer-overwrite-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="skill-transfer-overwrite-title" className="modal-title">
          目标已有不同内容
        </h3>
        <p className="modal-lead">
          {pendingTransfer.mode === "migrate" ? "迁移" : "复制"}到{" "}
          {pendingTransfer.targetLabel} 前需确认覆盖；确认前不会覆盖目标。
        </p>
        <div className="skill-diff-block">
          <h4 className="skills-subheading">待确认</h4>
          <ul className="diff-file-list">
            {pendingTransfer.needsConfirm.map((name) => (
              <li key={name}>
                <button
                  type="button"
                  className={
                    copyDiffSkill === name ? "diff-file-row selected" : "diff-file-row"
                  }
                  onClick={() => onSelectCopyDiffSkill(name)}
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
          {copyDiffSkill ? (
            <>
              <h4 className="skills-subheading">有差异的文件 · {copyDiffSkill}</h4>
              {copyDiffFiles.length === 0 ? (
                <p className="hint">没有哈希不同的文件</p>
              ) : (
                <ul className="diff-file-list">
                  {copyDiffFiles.map((path) => (
                    <li key={path}>
                      <button
                        type="button"
                        className={
                          copyDiffPath === path
                            ? "diff-file-row selected"
                            : "diff-file-row"
                        }
                        onClick={() => onOpenCopyDiffFile(path)}
                      >
                        {path}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {copyDiffSides ? (
                <div className="diff-panels">
                  <div className="diff-panel">
                    <h4 className="diff-panel-title">来源</h4>
                    <pre className="diff-panel-body">{copyDiffSides.libraryText}</pre>
                  </div>
                  <div className="diff-panel">
                    <h4 className="diff-panel-title">目标</h4>
                    <pre className="diff-panel-body">{copyDiffSides.slotText}</pre>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "处理中…" : "确认覆盖"}
          </button>
        </div>
      </div>
    </div>
  );
}
