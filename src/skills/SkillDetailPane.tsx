import TextDiffView from "../ui/TextDiffView";
import { sourceLabel, sourceTone } from "./labels";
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

/** Actionable / notable statuses first; consistent last. */
const STATUS_ORDER = [
  "modified",
  "notInstalled",
  "upgradable",
  "external",
  "localOnly",
  "libraryOnly",
  "consistent",
];

function relationKind(mark: string): "多处安装" | "可清理重复" {
  return mark.includes("多处安装") ? "多处安装" : "可清理重复";
}

/** Group by status; skip silent absences; expected-but-missing → 未安装. */
function summarizeAgentStatuses(
  libraryRow: LibrarySkillRow,
  agents: AgentScan[],
): { status: string; names: string[] }[] {
  const expected = new Set(libraryRow.expectedAgents);
  const byStatus = new Map<string, string[]>();

  function push(status: string, name: string) {
    const list = byStatus.get(status);
    if (list) {
      list.push(name);
    } else {
      byStatus.set(status, [name]);
    }
  }

  for (const agent of agents) {
    const status = libraryRow.agentStatuses[agent.id];
    if (status) {
      push(status, agent.displayName);
      continue;
    }
    if (expected.has(agent.id)) {
      push("notInstalled", agent.displayName);
    }
  }

  const ordered = STATUS_ORDER.filter((status) => byStatus.has(status));
  for (const status of byStatus.keys()) {
    if (!ordered.includes(status)) {
      ordered.push(status);
    }
  }
  return ordered.map((status) => ({
    status,
    names: byStatus.get(status) ?? [],
  }));
}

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
  const statusGroups =
    libraryRow && agents.length > 0
      ? summarizeAgentStatuses(libraryRow, agents)
      : [];
  const relation = props.duplicateMark
    ? relationKind(props.duplicateMark)
    : libraryRow?.alsoReadCollision || selectedSkill.skill.alsoReadCollision
      ? ("可清理重复" as const)
      : null;
  // When agents are already listed by status, don't repeat their names in the relation line.
  const relationDetail =
    props.duplicateMark && statusGroups.length === 0
      ? props.duplicateMark
      : relation === "可清理重复" && !props.duplicateMark
        ? "加载集内同名"
        : null;
  const showMeta = statusGroups.length > 0 || relation !== null;

  return (
    <div className="skill-detail">
      {showMeta ? (
        <dl className="inspector-meta">
          {statusGroups.map((group) => (
            <div key={group.status}>
              <dt className={`tone-${sourceTone(group.status)}`}>
                <span className="status-dot" aria-hidden />
                {sourceLabel(group.status)}
              </dt>
              <dd>{group.names.join("、")}</dd>
            </div>
          ))}
          {relation ? (
            <div className={relationDetail ? undefined : "inspector-meta-solo"}>
              <dt className={relation === "多处安装" ? "tone-local" : "tone-warn"}>
                <span className="status-dot" aria-hidden />
                {relation}
              </dt>
              {relationDetail ? <dd>{relationDetail}</dd> : null}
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
