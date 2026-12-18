import TextDiffView from "../ui/TextDiffView";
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
  agentLabel: string;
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
  const source = selectedSkill.source;
  const agentView = props.viewMode === "agent";
  const canWriteSlot = Boolean(props.selectedSlot?.writable);

  const showInstall = agentView && source === "notInstalled" && canWriteSlot;
  const showUpgrade = agentView && source === "upgradable";
  const showDiffActions = agentView && source === "modified";

  return (
    <div className="skill-detail">
      {showDiffActions ? null : (
        <header className="detail-head">
          <div className="detail-head-main">
            <h2 className="skills-heading">{selectedSkill.skill.name}</h2>
            <span className={`status-chip tone-${sourceTone(source)}`}>
              <span className="status-dot" aria-hidden />
              {sourceLabel(source)}
            </span>
          </div>
          {showInstall || showUpgrade ? (
            <div className="detail-head-actions">
              {showInstall ? (
                <button
                  type="button"
                  className="btn primary compact"
                  disabled={props.busy}
                  onClick={props.onInstall}
                >
                  安装到这个 Agent
                </button>
              ) : null}
              {showUpgrade ? (
                <button
                  type="button"
                  className="btn primary compact"
                  disabled={props.busy}
                  title="上游有新版本时执行 npx skills update，不会用库覆盖这个 Agent"
                  onClick={props.onUpgrade}
                >
                  升级
                </button>
              ) : null}
            </div>
          ) : null}
        </header>
      )}

      {showDiffActions ? (
        <div className="skill-detail-block skill-diff-block">
          {props.diffFiles.length > 1 ? (
            <select
              className="status-select diff-file-switch"
              aria-label="有改动的文件"
              value={props.selectedDiffPath ?? props.diffFiles[0]}
              onChange={(event) => props.onOpenDiffFile(event.target.value)}
            >
              {props.diffFiles.map((path) => (
                <option key={path} value={path}>
                  {path}
                </option>
              ))}
            </select>
          ) : props.diffFiles.length === 0 ? (
            <p className="hint">没有哈希不同的文件</p>
          ) : null}
          {props.diffSides ? (
            <TextDiffView
              leftLabel="库"
              rightLabel={props.agentLabel || "这个 Agent"}
              leftText={props.diffSides.libraryText}
              rightText={props.diffSides.slotText}
            />
          ) : null}
        </div>
      ) : null}

      {showDiffActions ? null : (
        <SkillPreview
          preview={props.preview}
          loading={props.previewLoading}
          error={props.previewError}
        />
      )}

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
    </div>
  );
}
