import TextDiffView from "../ui/TextDiffView";
import { sourceLabel } from "./labels";
import SkillPreview from "./SkillPreview";
import type {
  LibrarySkillRow,
  SelectedSkill,
  SkillDiffSides,
  SkillPreviewData,
  SlotScan,
} from "./types";
import type { AgentScan } from "./types";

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
  libraryRow?: LibrarySkillRow | null;
  agents?: AgentScan[];
  duplicateMark?: string;
  showDiff?: boolean;
  onToggleDiff?: () => void;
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

  const canDiff = agentView && source === "modified";
  const showDiffActions = canDiff && Boolean(props.showDiff);
  const libraryRow = props.libraryRow ?? null;
  const agents = props.agents ?? [];

  return (
    <div className="skill-detail">
      {libraryRow && agents.length > 0 ? (
        <dl className="inspector-meta">
          {agents.map((agent) => (
            <div key={agent.id}>
              <dt>{agent.displayName}</dt>
              <dd>
                {libraryRow.agentStatuses[agent.id]
                  ? sourceLabel(libraryRow.agentStatuses[agent.id])
                  : "未出现"}
              </dd>
            </div>
          ))}
          {props.duplicateMark ? (
            <div>
              <dt>重复</dt>
              <dd>{props.duplicateMark}</dd>
            </div>
          ) : null}
          {libraryRow.alsoReadCollision ? (
            <div>
              <dt>冲突</dt>
              <dd>同名冲突</dd>
            </div>
          ) : null}
        </dl>
      ) : props.duplicateMark || selectedSkill.skill.alsoReadCollision ? (
        <dl className="inspector-meta">
          {props.duplicateMark ? (
            <div>
              <dt>重复</dt>
              <dd>{props.duplicateMark}</dd>
            </div>
          ) : null}
          {selectedSkill.skill.alsoReadCollision ? (
            <div>
              <dt>冲突</dt>
              <dd>同名冲突</dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {canDiff ? (
        <div className="diff-toggle-row">
          <button
            type="button"
            className={props.showDiff ? "btn secondary compact" : "btn ghost compact"}
            onClick={props.onToggleDiff}
          >
            {props.showDiff ? "看原文" : "看差异"}
          </button>
        </div>
      ) : null}

      {showDiffActions ? (
        <div className="skill-detail-block skill-diff-block compare-layer">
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
          hideTitle={selectedSkill.skill.name}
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
