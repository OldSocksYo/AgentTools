import type { RefObject } from "react";
import { sourceLabel, sourceTone, STATUS_FILTERS } from "./labels";
import type {
  AgentScan,
  LibrarySkillRow,
  SelectedSkill,
  SkillEntry,
  SkillGroup,
  SlotScan,
  StatusFilter,
} from "./types";
import SkillBatchBar from "./SkillBatchBar";
import type { OtherAgentTarget } from "./types";

type LibraryProps = {
  mode: "library";
  rows: LibrarySkillRow[];
  agents: AgentScan[];
  selectedName: string | null;
  onOpen: (row: LibrarySkillRow) => void;
  duplicateNames: Set<string>;
};

type AgentProps = {
  mode: "agent";
  agent: AgentScan | null;
  slot: SlotScan | null;
  groups: SkillGroup[];
  folded: Record<string, boolean>;
  onToggleFold: (key: string) => void;
  selectedSkill: SelectedSkill | null;
  checkedSkills: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onOpenSkill: (skill: SkillEntry, source: string) => void;
  otherTargets: OtherAgentTarget[];
  targetAgentId: string | null;
  onTargetChange: (agentId: string | null) => void;
  busy: boolean;
  onCopy: () => void;
  onMigrate: () => void;
  onDelete: () => void;
  duplicateNames: Set<string>;
  canDedupe: boolean;
  onDedupe: () => void;
  canCheckUpdates: boolean;
  onCheckUpdates: () => void;
  canUpgrade: boolean;
  onUpgrade: () => void;
};

type SharedProps = {
  nameQuery: string;
  onNameQuery: (query: string) => void;
  nameFilterRef: RefObject<HTMLInputElement | null>;
  statusFilter: StatusFilter;
  onStatusFilter: (filter: StatusFilter) => void;
};

type Props = SharedProps & (LibraryProps | AgentProps);

function passesFilter(
  source: string,
  skillName: string,
  filter: StatusFilter,
  duplicateNames: Set<string>,
): boolean {
  if (filter === "all") {
    return true;
  }
  if (filter === "duplicate") {
    return duplicateNames.has(skillName);
  }
  return source === filter;
}

export default function SkillListPane(props: Props) {
  const checkedCount =
    props.mode === "agent"
      ? Object.values(props.checkedSkills).filter(Boolean).length
      : 0;

  return (
    <section className="skills-list-pane">
      <div className="skills-command">
        <div className="skills-toolbar">
          {props.mode === "agent" && props.slot ? (
            <div className="slot-path" title={props.slot.path}>
              {props.slot.path}
              {props.slot.writable ? "" : " · 只读"}
            </div>
          ) : (
            <div className="slot-path">库内全部 skill</div>
          )}
          <label className="name-filter">
            <span className="field-label">搜索</span>
            <input
              ref={props.nameFilterRef}
              value={props.nameQuery}
              onChange={(event) => props.onNameQuery(event.target.value)}
              placeholder="技能目录名"
            />
          </label>
          <div className="status-filters" role="group" aria-label="状态筛选">
            {STATUS_FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={
                  props.statusFilter === item.id
                    ? "status-filter current"
                    : "status-filter"
                }
                onClick={() => props.onStatusFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        {props.mode === "agent" ? (
          <SkillBatchBar
            checkedCount={checkedCount}
            busy={props.busy}
            writable={props.slot?.writable ?? false}
            otherTargets={props.otherTargets}
            targetAgentId={props.targetAgentId}
            onTargetChange={props.onTargetChange}
            onCopy={props.onCopy}
            onMigrate={props.onMigrate}
            onDelete={props.onDelete}
            canDedupe={props.canDedupe}
            onDedupe={props.onDedupe}
            canCheckUpdates={props.canCheckUpdates}
            onCheckUpdates={props.onCheckUpdates}
            canUpgrade={props.canUpgrade}
            onUpgrade={props.onUpgrade}
          />
        ) : null}
      </div>

      {props.mode === "library" ? (
        <LibraryList
          rows={props.rows}
          agents={props.agents}
          filter={props.statusFilter}
          selectedName={props.selectedName}
          onOpen={props.onOpen}
          duplicateNames={props.duplicateNames}
        />
      ) : props.slot ? (
        <AgentSkillList
          agent={props.agent}
          slot={props.slot}
          groups={props.groups}
          filter={props.statusFilter}
          folded={props.folded}
          onToggleFold={props.onToggleFold}
          selectedSkill={props.selectedSkill}
          checkedSkills={props.checkedSkills}
          onToggleChecked={props.onToggleChecked}
          onOpenSkill={props.onOpenSkill}
          otherTargets={props.otherTargets}
          duplicateNames={props.duplicateNames}
        />
      ) : (
        <p className="empty">在左侧选择 Agent，或先到顶栏「设置」登记槽位</p>
      )}
    </section>
  );
}

function LibraryList({
  rows,
  agents,
  filter,
  selectedName,
  onOpen,
  duplicateNames,
}: {
  rows: LibrarySkillRow[];
  agents: AgentScan[];
  filter: StatusFilter;
  selectedName: string | null;
  onOpen: (row: LibrarySkillRow) => void;
  duplicateNames: Set<string>;
}) {
  const visible = rows.filter((row) =>
    passesFilter(row.summarySource, row.name, filter, duplicateNames),
  );
  if (visible.length === 0) {
    if (rows.length === 0) {
      return (
        <p className="empty">
          库里还没有 skill。从 Agent 槽位「收入库」，或把正文放进库的 skills/。
        </p>
      );
    }
    return <p className="empty">没有匹配的 skill。试试清空搜索或换状态筛选。</p>;
  }
  return (
    <ul className="skill-list compact">
      {visible.map((row) => {
        const active = selectedName === row.name;
        return (
          <li key={row.name} className="skill-row">
            <button
              type="button"
              className={active ? "skill-select selected" : "skill-select"}
              onClick={() => onOpen(row)}
            >
              <span className="skill-name">{row.name}</span>
              <span className={`status-chip tone-${sourceTone(row.summarySource)}`}>
                <span className="status-dot" aria-hidden />
                {sourceLabel(row.summarySource)}
              </span>
              <span className="status-matrix" aria-label="各 Agent 状态">
                {agents.map((agent) => {
                  const source = row.agentStatuses[agent.id];
                  if (!source) {
                    return (
                      <span
                        key={agent.id}
                        className="matrix-dot tone-neutral"
                        title={`${agent.displayName}：未出现`}
                      />
                    );
                  }
                  return (
                    <span
                      key={agent.id}
                      className={`matrix-dot tone-${sourceTone(source)}`}
                      title={`${agent.displayName}：${sourceLabel(source)}`}
                    />
                  );
                })}
              </span>
              {row.alsoReadCollision ? (
                <span className="collision-mark">同名也会被读取</span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function AgentSkillList({
  agent,
  slot,
  groups,
  filter,
  folded,
  onToggleFold,
  selectedSkill,
  checkedSkills,
  onToggleChecked,
  onOpenSkill,
  otherTargets,
  duplicateNames,
}: {
  agent: AgentScan | null;
  slot: SlotScan;
  groups: SkillGroup[];
  filter: StatusFilter;
  folded: Record<string, boolean>;
  onToggleFold: (key: string) => void;
  selectedSkill: SelectedSkill | null;
  checkedSkills: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onOpenSkill: (skill: SkillEntry, source: string) => void;
  otherTargets: OtherAgentTarget[];
  duplicateNames: Set<string>;
}) {
  return (
    <>
      {agent?.alsoReadsNote ? <p className="also-reads">{agent.alsoReadsNote}</p> : null}
      {filter === "duplicate" ? (
        <DuplicateList
          slot={slot}
          groups={groups}
          duplicateNames={duplicateNames}
          selectedSkill={selectedSkill}
          checkedSkills={checkedSkills}
          onToggleChecked={onToggleChecked}
          onOpenSkill={onOpenSkill}
          otherTargets={otherTargets}
        />
      ) : (
        groups.map((group) => {
          if (filter !== "all" && group.source !== filter) {
            return null;
          }
          if (group.skills.length === 0 && group.source === "upgradable") {
            return null;
          }
          const key = `${agent?.id ?? ""}|${slot.path}|${group.source}`;
          const isFolded = folded[key] ?? group.foldedByDefault;
          const skills =
            filter === "all"
              ? group.skills
              : group.skills.filter((s) =>
                  passesFilter(group.source, s.name, filter, duplicateNames),
                );
          return (
            <div key={group.source} className="skill-group">
              <button
                type="button"
                className="group-toggle"
                onClick={() => onToggleFold(key)}
              >
                <span className={`status-chip tone-${sourceTone(group.source)}`}>
                  <span className="status-dot" aria-hidden />
                  {sourceLabel(group.source)}
                </span>
                <span className="group-count">（{skills.length}）</span>
                <span className="group-chevron">{isFolded ? "▸" : "▾"}</span>
              </button>
              {!isFolded ? (
                skills.length === 0 ? (
                  <p className="empty">没有匹配的 skill</p>
                ) : (
                  <ul className="skill-list compact">
                    {skills.map((skill) => {
                      const active = selectedSkill?.skill.name === skill.name;
                      const canSelect = group.source !== "notInstalled";
                      const showCheck =
                        canSelect && (otherTargets.length > 0 || slot.writable);
                      return (
                        <li key={skill.name} className="skill-row">
                          {showCheck ? (
                            <label className="skill-check">
                              <input
                                type="checkbox"
                                checked={checkedSkills[skill.name] ?? false}
                                onChange={(event) =>
                                  onToggleChecked(skill.name, event.target.checked)
                                }
                              />
                            </label>
                          ) : null}
                          <button
                            type="button"
                            className={active ? "skill-select selected" : "skill-select"}
                            onClick={() => onOpenSkill(skill, group.source)}
                          >
                            <span className="skill-name">{skill.name}</span>
                            <span className={`status-chip tone-${sourceTone(group.source)}`}>
                              <span className="status-dot" aria-hidden />
                              {sourceLabel(group.source)}
                            </span>
                            {skill.alsoReadCollision ? (
                              <span className="collision-mark">同名也会被读取</span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )
              ) : null}
            </div>
          );
        })
      )}
    </>
  );
}

function DuplicateList({
  slot,
  groups,
  duplicateNames,
  selectedSkill,
  checkedSkills,
  onToggleChecked,
  onOpenSkill,
  otherTargets,
}: {
  slot: SlotScan;
  groups: SkillGroup[];
  duplicateNames: Set<string>;
  selectedSkill: SelectedSkill | null;
  checkedSkills: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onOpenSkill: (skill: SkillEntry, source: string) => void;
  otherTargets: OtherAgentTarget[];
}) {
  const rows: { skill: SkillEntry; source: string }[] = [];
  for (const group of groups) {
    for (const skill of group.skills) {
      if (duplicateNames.has(skill.name)) {
        rows.push({ skill, source: group.source });
      }
    }
  }
  if (rows.length === 0) {
    return (
      <p className="empty">没有跨槽重复的 skill。换到其它状态筛选，或先完成多 Agent 扫描。</p>
    );
  }
  return (
    <div className="skill-group">
      <div className="group-toggle static">
        <span className="status-chip tone-warn">
          <span className="status-dot" aria-hidden />
          重复
        </span>
        <span className="group-count">（{rows.length}）</span>
      </div>
      <ul className="skill-list compact">
        {rows.map(({ skill, source }) => {
          const active = selectedSkill?.skill.name === skill.name;
          const showCheck = otherTargets.length > 0 || slot.writable;
          return (
            <li key={`${source}-${skill.name}`} className="skill-row">
              {showCheck ? (
                <label className="skill-check">
                  <input
                    type="checkbox"
                    checked={checkedSkills[skill.name] ?? false}
                    onChange={(event) =>
                      onToggleChecked(skill.name, event.target.checked)
                    }
                  />
                </label>
              ) : null}
              <button
                type="button"
                className={active ? "skill-select selected" : "skill-select"}
                onClick={() => onOpenSkill(skill, source)}
              >
                <span className="skill-name">{skill.name}</span>
                <span className={`status-chip tone-${sourceTone(source)}`}>
                  <span className="status-dot" aria-hidden />
                  {sourceLabel(source)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
