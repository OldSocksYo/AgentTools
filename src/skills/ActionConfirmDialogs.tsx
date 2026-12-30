import { shortPaths } from "../ui/shortPath";
import TextDiffView from "../ui/TextDiffView";
import type {
  DuplicateGroup,
  PendingDedupe,
  PendingDelete,
  PendingLibraryDelete,
  PendingLockRepair,
  PendingTransfer,
  PendingUpgradeAdopt,
  SkillDiffSides,
} from "./types";

export function LibraryDeleteConfirmDialog({
  pending,
  busy,
  onConfirm,
  onCancel,
}: {
  pending: PendingLibraryDelete;
  busy: boolean;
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
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-skill-delete-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="library-skill-delete-title" className="modal-title">
          确认从库删除
        </h3>
        <p className="modal-lead">
          将从库删除正文：{pending.skillNames.join("、")}
        </p>
        {pending.preview.warnings.length > 0 ? (
          <ul className="delete-warnings">
            {pending.preview.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : (
          <p className="hint">仅删除库里的正文与期望安装记录；各 Agent 里已经装上的副本不受影响。</p>
        )}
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
          将从这个 Agent 删除：{pendingDelete.skillNames.join("、")}
        </p>
        {pendingDelete.preview.warnings.length > 0 ? (
          <ul className="delete-warnings">
            {pendingDelete.preview.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : canAlsoDeleteLibrary ? (
          <p className="hint">
            只删这个 Agent 里的副本，库里的正文默认保留；若要一并删掉，请勾选下方选项。
          </p>
        ) : (
          <p className="hint">
            {singleName
              ? "只删这个 Agent 里的这一份；库里没有同名正文，库不受影响。"
              : "只从这个 Agent 删除所选 skill；库正文不受影响。"}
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

function slotColumns(groups: DuplicateGroup[]) {
  const byPath = new Map<
    string,
    { slotPath: string; agentId: string; displayName: string }
  >();
  const agentSlotCounts = new Map<string, number>();
  for (const group of groups) {
    for (const loc of writableLocations(group)) {
      if (!byPath.has(loc.slotPath)) {
        byPath.set(loc.slotPath, {
          slotPath: loc.slotPath,
          agentId: loc.agentId,
          displayName: loc.agentDisplayName,
        });
        agentSlotCounts.set(
          loc.agentId,
          (agentSlotCounts.get(loc.agentId) ?? 0) + 1,
        );
      }
    }
  }
  const pathLabels = shortPaths([...byPath.keys()]);
  return [...byPath.values()]
    .map((col) => ({
      ...col,
      header:
        (agentSlotCounts.get(col.agentId) ?? 0) > 1
          ? `${col.displayName} · ${pathLabels.get(col.slotPath) ?? col.slotPath}`
          : col.displayName,
    }))
    .sort((a, b) => {
      if (a.agentId === "general" && b.agentId !== "general") return -1;
      if (b.agentId === "general" && a.agentId !== "general") return 1;
      const byName = a.displayName.localeCompare(b.displayName);
      if (byName !== 0) return byName;
      return a.slotPath.localeCompare(b.slotPath);
    });
}

function summarizeRemovals(
  groups: DuplicateGroup[],
  remove: PendingDedupe["preview"]["remove"],
) {
  const allPaths: string[] = [];
  for (const group of groups) {
    for (const loc of group.locations) {
      allPaths.push(loc.slotPath);
    }
  }
  const pathLabels = shortPaths(allPaths);
  const labelBySlot = new Map<string, string>();
  for (const group of groups) {
    for (const loc of group.locations) {
      labelBySlot.set(
        loc.slotPath,
        `${loc.agentDisplayName} · ${pathLabels.get(loc.slotPath) ?? loc.slotPath}`,
      );
    }
  }
  const counts = new Map<string, number>();
  for (const rem of remove) {
    const label = labelBySlot.get(rem.slotPath) ?? rem.slotPath;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

export function DedupeConfirmDialog({
  pending,
  busy,
  onApplyKeep,
  onConfirm,
  onCancel,
}: {
  pending: PendingDedupe;
  busy: boolean;
  onApplyKeep: (keepBySkill: Record<string, string>) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const columns = slotColumns(pending.groups);
  const sortedGroups = [...pending.groups].sort((a, b) =>
    a.key.localeCompare(b.key),
  );
  const removalSummary = summarizeRemovals(pending.groups, pending.preview.remove);

  function fillColumn(slotPath: string) {
    const next: Record<string, string> = { ...pending.keepBySkill };
    for (const group of pending.groups) {
      const loc = writableLocations(group).find((item) => item.slotPath === slotPath);
      if (loc) {
        next[group.key] = loc.slotPath;
      }
    }
    onApplyKeep(next);
  }

  function setKeep(skillName: string, slotPath: string) {
    onApplyKeep({
      ...pending.keepBySkill,
      [skillName]: slotPath,
    });
  }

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
          共 {pending.groups.length} 个可清理重复（加载集内同名）。每一行选保留哪边，其它可写副本会删掉；默认偏被读取的一侧。
        </p>
        {pending.skippedCount ? (
          <p className="hint">
            所选里有 {pending.skippedCount} 项不是可清理重复（例如多处安装），这次只处理可清理项。
          </p>
        ) : null}

        <div className="dedupe-fill-bar">
          <span className="hint">一键填满：</span>
          {columns.map((col) => (
            <button
              key={col.slotPath}
              type="button"
              className="btn compact"
              disabled={busy}
              onClick={() => fillColumn(col.slotPath)}
            >
              全部{col.header}
            </button>
          ))}
        </div>

        <div className="dedupe-table-wrap">
          <table className="dedupe-table">
            <thead>
              <tr>
                <th scope="col">Skill</th>
                {columns.map((col) => (
                  <th key={col.slotPath} scope="col">
                    {col.header}
                    {col.agentId === "general" ? " · 荐" : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortedGroups.map((group) => {
                const locs = writableLocations(group);
                const selected =
                  pending.keepBySkill[group.key] ?? locs[0]?.slotPath ?? "";
                return (
                  <tr key={group.key}>
                    <th scope="row" title={group.key}>
                      {group.key}
                    </th>
                    {columns.map((col) => {
                      const loc = locs.find((item) => item.slotPath === col.slotPath);
                      if (!loc) {
                        return (
                          <td key={col.slotPath} className="dedupe-cell-empty">
                            —
                          </td>
                        );
                      }
                      return (
                        <td key={col.slotPath}>
                          <label className="dedupe-cell-choice">
                            <input
                              type="radio"
                              name={`keep-${group.key}`}
                              checked={selected === loc.slotPath}
                              disabled={busy}
                              aria-label={`保留 ${group.key} 在 ${col.header}`}
                              onChange={() => setKeep(group.key, loc.slotPath)}
                            />
                          </label>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="hint dedupe-summary">
          {pending.preview.remove.length === 0
            ? "没有需要删除的副本。"
            : `将删除 ${pending.preview.remove.length} 份重复：${removalSummary
                .map(([label, count]) => `${label} ${count} 个`)
                .join("、")}。`}
        </p>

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
          库中也有同名正文：{pending.skillNames.join("、")}。要把这个 Agent
          上的新版本写回库吗？
        </p>
        <p className="hint">
          「写回库」会改库里的正文，这个 Agent 不动。选「保持库不动」则只保留这个 Agent
          的升级结果，库正文不变。
        </p>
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
            {busy ? "处理中…" : "写回库"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function LockRepairConfirmDialog({
  pending,
  busy,
  busyMode = null,
  onMergePeer,
  onInstallCli,
  onCancel,
}: {
  pending: PendingLockRepair;
  busy: boolean;
  /** Which action is running, for button labels. */
  busyMode?: "merge" | "cli" | null;
  onMergePeer: () => void;
  onInstallCli: () => void;
  onCancel: () => void;
}) {
  const count = pending.skillNames.length;
  const nameHint =
    count === 1 ? `「${pending.skillNames[0]}」` : `${count} 个未入锁的工具安装 skill`;
  const command = `npx skills add ${pending.source} -g -a ${pending.cliAgent} -y`;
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
        aria-labelledby="skill-lock-repair-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="skill-lock-repair-title" className="modal-title">
          补上安装记录
        </h3>
        <p className="modal-lead">
          「{pending.agentLabel}」上有 {nameHint}：目录在、锁里没有。可靠做法只有两条，不要本机拼写假锁。
        </p>
        <p className="hint">
          1. 合并对端锁：选择另一台机器上的{" "}
          <code>.skill-lock.json</code> / <code>skills-lock.json</code>
          ，只写入所选名字的条目。
          <br />
          2. 用 CLI 按名安装：可能覆盖本地文件。命令：
          <code>{command}</code>
          （另加各 skill 的 <code>-s</code>）。
        </p>
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={onInstallCli}
          >
            {busy && busyMode === "cli" ? "安装中…" : "用 CLI 按名安装"}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={onMergePeer}
          >
            {busy && busyMode === "merge" ? "合并中…" : "合并对端锁"}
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
                <TextDiffView
                  leftLabel="来源"
                  rightLabel="目标"
                  leftText={copyDiffSides.libraryText}
                  rightText={copyDiffSides.slotText}
                />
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
