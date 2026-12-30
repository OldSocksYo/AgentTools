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
              <dt>
                {props.duplicateMark.includes("多处安装")
                  ? "多处安装"
                  : "可清理重复"}
              </dt>
              <dd>{props.duplicateMark}</dd>
            </div>
          ) : libraryRow.alsoReadCollision ? (
            <div>
              <dt>可清理重复</dt>
              <dd>加载集内同名</dd>
            </div>
          ) : null}
        </dl>
      ) : props.duplicateMark || selectedSkill.skill.alsoReadCollision ? (
        <dl className="inspector-meta">
          {props.duplicateMark ? (
            <div>
              <dt>
                {props.duplicateMark.includes("多处安装")
                  ? "多处安装"
                  : "可清理重复"}
              </dt>
              <dd>{props.duplicateMark}</dd>
            </div>
          ) : selectedSkill.skill.alsoReadCollision ? (
            <div>
              <dt>可清理重复</dt>
              <dd>加载集内同名</dd>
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
    </div>
  );
}
