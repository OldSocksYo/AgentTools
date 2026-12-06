import { sourceLabel, sourceTone } from "./labels";
import SkillPreview from "./SkillPreview";
import type {
  SelectedSkill,
  SkillDiffSides,
  SkillPreviewData,
  SlotScan,
} from "./types";

type Props = {
  viewMode: "library" | "agent";
  selectedSkill: SelectedSkill;
  selectedSlot: SlotScan | null;
  preview: SkillPreviewData | null;
  previewLoading: boolean;
  previewError: string | null;
  busy: boolean;
  diffFiles: string[];
  selectedDiffPath: string | null;
  diffSides: SkillDiffSides | null;
  onOpenDiffFile: (path: string) => void;
  onInstall: () => void;
  onOverwrite: () => void;
  onAdopt: () => void;
  onUpgrade?: () => void;
  cliWarnings: string[];
  cliMessage: string | null;
};

export default function SkillDetailPane(props: Props) {
  return (
    <section className="skills-detail-pane">
      <SkillDetailBody {...props} />
    </section>
  );
}

function SkillDetailBody(props: Props) {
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

      {props.viewMode === "agent" &&
      selectedSkill.source === "notInstalled" &&
      props.selectedSlot?.writable ? (
        <div className="skill-detail-block primary-actions">
          <button
            type="button"
            className="btn primary"
            disabled={props.busy}
            onClick={props.onInstall}
          >
            安装到当前槽位
          </button>
        </div>
      ) : null}

      {props.viewMode === "agent" && selectedSkill.source === "upgradable" ? (
        <div className="skill-detail-block primary-actions">
          <p className="hint">
            可升级表示上游有新版本；动作为 <code>npx skills update</code>
            ，不是用库覆盖槽位。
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
              className="btn primary"
              disabled={props.busy || !props.selectedSlot?.writable}
              onClick={props.onOverwrite}
            >
              用库覆盖槽位
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={props.busy}
              onClick={props.onAdopt}
            >
              用槽位更新库
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
