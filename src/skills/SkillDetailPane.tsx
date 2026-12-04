import { sourceLabel, sourceTone } from "./labels";
import SkillPreview from "./SkillPreview";
import type {
  AgentScan,
  LibrarySkillRow,
  PendingDedupe,
  PendingDelete,
  PendingTransfer,
  PendingUpgradeAdopt,
  SelectedSkill,
  SkillDiffSides,
  SkillPreviewData,
  SlotScan,
} from "./types";

type Props = {
  viewMode: "library" | "agent";
  agents: AgentScan[];
  selectedSkill: SelectedSkill | null;
  libraryRow: LibrarySkillRow | null;
  selectedSlot: SlotScan | null;
  preview: SkillPreviewData | null;
  previewLoading: boolean;
  previewError: string | null;
  busy: boolean;
  importAgents: Record<string, boolean>;
  onImportAgents: (next: Record<string, boolean>) => void;
  expectedAgents: Record<string, boolean>;
  onExpectedAgents: (next: Record<string, boolean>) => void;
  expectedMachinesText: string;
  onExpectedMachinesText: (text: string) => void;
  diffFiles: string[];
  selectedDiffPath: string | null;
  diffSides: SkillDiffSides | null;
  onOpenDiffFile: (path: string) => void;
  onImport: () => void;
  onSaveExpected: () => void;
  onInstall: () => void;
  onOverwrite: () => void;
  onAdopt: () => void;
  onUpgrade?: () => void;
  /** Library view: install / open diff for a specific agent. */
  onLibraryInstall?: (agentId: string) => void;
  onLibraryInspect?: (agentId: string) => void;
  cliWarnings: string[];
  cliMessage: string | null;
  pendingDelete: PendingDelete | null;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onToggleAlsoDeleteLibrary: (checked: boolean) => void;
  pendingTransfer: PendingTransfer | null;
  copyDiffSkill: string | null;
  onSelectCopyDiffSkill: (name: string) => void;
  copyDiffFiles: string[];
  copyDiffPath: string | null;
  copyDiffSides: SkillDiffSides | null;
  onOpenCopyDiffFile: (path: string) => void;
  onConfirmCopyOverwrite: () => void;
  onCancelTransfer: () => void;
  pendingDedupe: PendingDedupe | null;
  onConfirmDedupe: () => void;
  onCancelDedupe: () => void;
  pendingUpgradeAdopt: PendingUpgradeAdopt | null;
  onConfirmUpgradeAdopt: () => void;
  onSkipUpgradeAdopt: () => void;
};

export default function SkillDetailPane(props: Props) {
  const drawerOpen = Boolean(
    props.pendingDelete ||
      props.pendingTransfer ||
      props.pendingDedupe ||
      props.pendingUpgradeAdopt,
  );

  return (
    <section className="skills-detail-pane">
      {!props.selectedSkill && !drawerOpen ? (
        <div className="detail-empty">
          <p className="empty">在中间列表点选一个 skill，查看差异与安装操作</p>
        </div>
      ) : null}

      {props.selectedSkill && !drawerOpen ? (
        <SkillDetailBody {...props} selectedSkill={props.selectedSkill} />
      ) : null}

      {drawerOpen ? (
        <div className="detail-drawer" role="dialog" aria-modal="true">
          {props.pendingDelete ? (
            <DeleteConfirm
              pendingDelete={props.pendingDelete}
              selectedSlot={props.selectedSlot}
              busy={props.busy}
              onConfirm={props.onConfirmDelete}
              onCancel={props.onCancelDelete}
              onToggleAlsoDeleteLibrary={props.onToggleAlsoDeleteLibrary}
            />
          ) : null}
          {props.pendingTransfer ? (
            <TransferConfirm
              pendingTransfer={props.pendingTransfer}
              busy={props.busy}
              copyDiffSkill={props.copyDiffSkill}
              onSelectCopyDiffSkill={props.onSelectCopyDiffSkill}
              copyDiffFiles={props.copyDiffFiles}
              copyDiffPath={props.copyDiffPath}
              copyDiffSides={props.copyDiffSides}
              onOpenCopyDiffFile={props.onOpenCopyDiffFile}
              onConfirm={props.onConfirmCopyOverwrite}
              onCancel={props.onCancelTransfer}
            />
          ) : null}
          {props.pendingDedupe ? (
            <DedupeConfirm
              pending={props.pendingDedupe}
              busy={props.busy}
              onConfirm={props.onConfirmDedupe}
              onCancel={props.onCancelDedupe}
            />
          ) : null}
          {props.pendingUpgradeAdopt ? (
            <UpgradeAdoptConfirm
              pending={props.pendingUpgradeAdopt}
              busy={props.busy}
              onConfirm={props.onConfirmUpgradeAdopt}
              onSkip={props.onSkipUpgradeAdopt}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function SkillDetailBody(props: Props & { selectedSkill: SelectedSkill }) {
  const { selectedSkill } = props;

  return (
    <div className="skill-detail">
      <header className="detail-head">
        <h2 className="skills-heading">{selectedSkill.skill.name}</h2>
        <span className={`status-chip tone-${sourceTone(selectedSkill.source)}`}>
          <span className="status-dot" aria-hidden />
          {sourceLabel(selectedSkill.source)}
        </span>
      </header>

      <SkillPreview
        preview={props.preview}
        loading={props.previewLoading}
        error={props.previewError}
      />

      {props.viewMode === "library" && props.libraryRow ? (
        <div className="skill-detail-block">
          <h3 className="skills-subheading">各 Agent 状态</h3>
          <ul className="agent-status-list">
            {props.agents.map((agent) => {
              const source = props.libraryRow!.agentStatuses[agent.id];
              const writable = agent.slots.some((s) => s.writable);
              return (
                <li key={agent.id} className="agent-status-row">
                  <span className="agent-status-name">{agent.displayName}</span>
                  {source ? (
                    <span className={`status-chip tone-${sourceTone(source)}`}>
                      <span className="status-dot" aria-hidden />
                      {sourceLabel(source)}
                    </span>
                  ) : (
                    <span className="status-chip tone-neutral">
                      <span className="status-dot" aria-hidden />
                      未出现
                    </span>
                  )}
                  <span className="agent-status-actions">
                    {source === "notInstalled" && writable ? (
                      <button
                        type="button"
                        className="btn"
                        disabled={props.busy}
                        onClick={() => props.onLibraryInstall?.(agent.id)}
                      >
                        安装
                      </button>
                    ) : null}
                    {source === "modified" ? (
                      <button
                        type="button"
                        className="btn"
                        disabled={props.busy}
                        onClick={() => props.onLibraryInspect?.(agent.id)}
                      >
                        查看差异
                      </button>
                    ) : null}
                    {source && source !== "notInstalled" && source !== "modified" ? (
                      <button
                        type="button"
                        className="btn ghost"
                        disabled={props.busy}
                        onClick={() => props.onLibraryInspect?.(agent.id)}
                      >
                        打开
                      </button>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {selectedSkill.source === "localOnly" && props.viewMode === "agent" ? (
        <div className="skill-detail-block">
          <h3 className="skills-subheading">收入库</h3>
          <p className="hint">勾选期望安装到哪些已登记 Agent（当前 Agent 默认勾上）</p>
          <ul className="agent-check-list">
            {props.agents.map((agent) => (
              <li key={agent.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={props.importAgents[agent.id] ?? false}
                    onChange={(event) =>
                      props.onImportAgents({
                        ...props.importAgents,
                        [agent.id]: event.target.checked,
                      })
                    }
                  />
                  {agent.displayName}
                </label>
              </li>
            ))}
          </ul>
          <button type="button" className="btn primary" disabled={props.busy} onClick={props.onImport}>
            收入库
          </button>
        </div>
      ) : null}

      {selectedSkill.skill.inLibrary ? (
        <div className="skill-detail-block">
          <h3 className="skills-subheading">期望安装</h3>
          <p className="hint">
            只写 Agent 与可选机器名，不含绝对路径。机器名留空表示每台登记了该 Agent 的电脑都算。
          </p>
          <ul className="agent-check-list">
            {props.agents.map((agent) => (
              <li key={agent.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={props.expectedAgents[agent.id] ?? false}
                    onChange={(event) =>
                      props.onExpectedAgents({
                        ...props.expectedAgents,
                        [agent.id]: event.target.checked,
                      })
                    }
                  />
                  {agent.displayName}
                </label>
              </li>
            ))}
          </ul>
          <label className="machines-field">
            机器名（可选，逗号分隔）
            <input
              value={props.expectedMachinesText}
              onChange={(event) => props.onExpectedMachinesText(event.target.value)}
              placeholder="留空 = 所有机器"
            />
          </label>
          <button
            type="button"
            className="btn primary"
            disabled={props.busy}
            onClick={props.onSaveExpected}
          >
            保存期望安装
          </button>
        </div>
      ) : null}

      {props.viewMode === "agent" &&
      selectedSkill.source === "notInstalled" &&
      props.selectedSlot?.writable ? (
        <div className="skill-detail-block primary-actions">
          <button type="button" className="btn primary" disabled={props.busy} onClick={props.onInstall}>
            安装到当前槽位
          </button>
        </div>
      ) : null}

      {props.viewMode === "agent" && selectedSkill.source === "upgradable" ? (
        <div className="skill-detail-block primary-actions">
          <p className="hint">
            可升级表示上游有新版本；动作为 <code>npx skills update</code>，不是用库覆盖。
          </p>
          <button
            type="button"
            className="btn primary"
            disabled={props.busy}
            onClick={props.onUpgrade}
          >
            升级
          </button>
        </div>
      ) : null}

      {props.cliWarnings.length > 0 || props.cliMessage ? (
        <div className="skill-detail-block">
          <h3 className="skills-subheading">CLI 输出</h3>
          {props.cliWarnings.length > 0 ? (
            <ul className="cli-warnings">
              {props.cliWarnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
          {props.cliMessage ? <pre className="cli-output">{props.cliMessage}</pre> : null}
        </div>
      ) : null}

      {props.viewMode === "agent" && selectedSkill.source === "modified" ? (
        <div className="skill-detail-block skill-diff-block">
          <h3 className="skills-subheading">有改动的文件</h3>
          {props.diffFiles.length === 0 ? (
            <p className="hint">没有哈希不同的文件</p>
          ) : (
            <ul className="diff-file-list">
              {props.diffFiles.map((path) => (
                <li key={path}>
                  <button
                    type="button"
                    className={
                      props.selectedDiffPath === path
                        ? "diff-file-row selected"
                        : "diff-file-row"
                    }
                    onClick={() => props.onOpenDiffFile(path)}
                  >
                    {path}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {props.diffSides ? (
            <div className="diff-panels">
              <div className="diff-panel">
                <h4 className="diff-panel-title">库</h4>
                <pre className="diff-panel-body">{props.diffSides.libraryText}</pre>
              </div>
              <div className="diff-panel">
                <h4 className="diff-panel-title">槽位</h4>
                <pre className="diff-panel-body">{props.diffSides.slotText}</pre>
              </div>
            </div>
          ) : null}
          <div className="diff-actions">
            <button
              type="button"
              className="btn"
              disabled={props.busy || !props.selectedSlot?.writable}
              onClick={props.onOverwrite}
            >
              用库覆盖
            </button>
            <button type="button" className="btn" disabled={props.busy} onClick={props.onAdopt}>
              采纳
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DeleteConfirm({
  pendingDelete,
  selectedSlot,
  busy,
  onConfirm,
  onCancel,
  onToggleAlsoDeleteLibrary,
}: {
  pendingDelete: PendingDelete;
  selectedSlot: SlotScan | null;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onToggleAlsoDeleteLibrary: (checked: boolean) => void;
}) {
  const singleName =
    pendingDelete.skillNames.length === 1 ? pendingDelete.skillNames[0] : null;
  const singleInLibrary = singleName
    ? (selectedSlot?.groups
        .flatMap((group) => group.skills)
        .find((skill) => skill.name === singleName)?.inLibrary ?? false)
    : false;

  return (
    <div className="drawer-panel">
      <h2 className="skills-heading">确认删除</h2>
      <p className="skill-detail-source">
        将从当前槽位删除：{pendingDelete.skillNames.join("、")}
      </p>
      {pendingDelete.preview.warnings.length > 0 ? (
        <ul className="delete-warnings">
          {pendingDelete.preview.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : (
        <p className="hint">库里的正文默认保留，除非下方勾选同时从库删除。</p>
      )}
      {singleName && singleInLibrary ? (
        <label className="also-delete-library">
          <input
            type="checkbox"
            checked={pendingDelete.alsoDeleteLibrary}
            onChange={(event) => onToggleAlsoDeleteLibrary(event.target.checked)}
          />
          同时从库删除
        </label>
      ) : null}
      <div className="diff-actions">
        <button type="button" className="btn danger" disabled={busy} onClick={onConfirm}>
          确认删除
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}

function TransferConfirm({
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
    <div className="drawer-panel">
      <h2 className="skills-heading">目标已有不同内容</h2>
      <p className="skill-detail-source">
        {pendingTransfer.mode === "migrate" ? "迁移" : "复制"}到{" "}
        {pendingTransfer.targetLabel} 前需确认覆盖；确认前不会覆盖目标。
      </p>
      <div className="skill-detail-block skill-diff-block">
        <h3 className="skills-subheading">待确认</h3>
        <ul className="diff-file-list">
          {pendingTransfer.needsConfirm.map((name) => (
            <li key={name}>
              <button
                type="button"
                className={copyDiffSkill === name ? "diff-file-row selected" : "diff-file-row"}
                onClick={() => onSelectCopyDiffSkill(name)}
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
        {copyDiffSkill ? (
          <>
            <h3 className="skills-subheading">有差异的文件 · {copyDiffSkill}</h3>
            {copyDiffFiles.length === 0 ? (
              <p className="hint">没有哈希不同的文件</p>
            ) : (
              <ul className="diff-file-list">
                {copyDiffFiles.map((path) => (
                  <li key={path}>
                    <button
                      type="button"
                      className={
                        copyDiffPath === path ? "diff-file-row selected" : "diff-file-row"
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
        <div className="diff-actions">
          <button type="button" className="btn primary" disabled={busy} onClick={onConfirm}>
            确认覆盖
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}

function DedupeConfirm({
  pending,
  busy,
  onConfirm,
  onCancel,
}: {
  pending: PendingDedupe;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="drawer-panel">
      <h2 className="skills-heading">确认去重清理</h2>
      <p className="skill-detail-source">
        将处理：{pending.skillNames.join("、")}
      </p>
      {pending.preview.remove.length > 0 ? (
        <ul className="delete-warnings">
          {pending.preview.remove.map((rem) => (
            <li key={`${rem.slotPath}|${rem.skillName}`}>
              从槽位删除「{rem.skillName}」· {rem.slotPath}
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
      <div className="diff-actions">
        <button type="button" className="btn primary" disabled={busy} onClick={onConfirm}>
          确认清理
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}

function UpgradeAdoptConfirm({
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
    <div className="drawer-panel">
      <h2 className="skills-heading">升级完成</h2>
      <p className="skill-detail-source">
        库中也有同名正文：{pending.skillNames.join("、")}。是否把槽位上的新版本采纳进库？
      </p>
      <p className="hint">选择「保持库不动」则只保留槽位升级结果，库正文不变。</p>
      <div className="diff-actions">
        <button type="button" className="btn primary" disabled={busy} onClick={onConfirm}>
          采纳进库
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onSkip}>
          保持库不动
        </button>
      </div>
    </div>
  );
}
