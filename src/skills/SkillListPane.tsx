import { useEffect, useState, type RefObject } from "react";
import {
  expectedScopeChip,
  sourceLabel,
  sourceTone,
  STATUS_FILTER_OPTIONS,
} from "./labels";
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

type FlatRow = { skill: SkillEntry; source: string };

type LibraryProps = {
  mode: "library";
  rows: LibrarySkillRow[];
  agents: AgentScan[];
  selectedName: string | null;
  onOpen: (row: LibrarySkillRow) => void;
  busy: boolean;
  onInstallRow: (row: LibrarySkillRow) => void;
  onExpectedRow: (row: LibrarySkillRow) => void;
  onDiffRow: (row: LibrarySkillRow) => void;
  duplicateNames: Set<string>;
};

type AgentProps = {
  mode: "agent";
  agent: AgentScan | null;
  slot: SlotScan | null;
  groups: SkillGroup[];
  selectedSkill: SelectedSkill | null;
  checkedSkills: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onOpenSkill: (skill: SkillEntry, source: string) => void;
  busy: boolean;
  canTransfer: boolean;
  canImport: boolean;
  onImport: () => void;
  onImportNames: (names: string[]) => void;
  onCopyNames: (names: string[]) => void;
  onMigrateNames: (names: string[]) => void;
  onDeleteNames: (names: string[]) => void;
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

function flattenGroups(groups: SkillGroup[]): FlatRow[] {
  const rows: FlatRow[] = [];
  for (const group of groups) {
    for (const skill of group.skills) {
      rows.push({ skill, source: group.source });
    }
  }
  rows.sort((a, b) => a.skill.name.localeCompare(b.skill.name));
  return rows;
}

export default function SkillListPane(props: Props) {
  const visibleNameSet =
    props.mode === "agent"
      ? new Set(
          flattenGroups(props.groups)
            .filter((row) =>
              passesFilter(
                row.source,
                row.skill.name,
                props.statusFilter,
                props.duplicateNames,
              ),
            )
            .map((row) => row.skill.name),
        )
      : new Set<string>();
  const checkedNames =
    props.mode === "agent"
      ? Object.entries(props.checkedSkills)
          .filter(([name, on]) => on && visibleNameSet.has(name))
          .map(([name]) => name)
      : [];
  const checkedCount = checkedNames.length;

  const notInstalledCount =
    props.mode === "library"
      ? props.rows.filter((row) => row.summarySource === "notInstalled").length
      : props.mode === "agent"
        ? flattenGroups(props.groups).filter((row) => row.source === "notInstalled")
            .length
        : 0;

  return (
    <section className="skills-list-pane">
      <div className="skills-command">
        <div className="list-toolbar">
          <div className="list-toolbar-main">
            {props.mode === "agent" && props.slot ? (
              <div className="slot-path" title={props.slot.path}>
                {props.slot.path}
                {props.slot.writable ? "" : " · 只读"}
              </div>
            ) : (
              <div className="slot-path">技能库</div>
            )}
            <div className="list-toolbar-controls">
              <input
                ref={props.nameFilterRef}
                className="name-filter-inline"
                value={props.nameQuery}
                onChange={(event) => props.onNameQuery(event.target.value)}
                placeholder="搜索 skill 名"
                aria-label="搜索 skill 名"
              />
              <select
                className="status-select"
                value={props.statusFilter}
                onChange={(event) =>
                  props.onStatusFilter(event.target.value as StatusFilter)
                }
                aria-label="状态筛选"
              >
                {STATUS_FILTER_OPTIONS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              {notInstalledCount > 0 ? (
                <button
                  type="button"
                  className={
                    props.statusFilter === "notInstalled"
                      ? "not-installed-badge current"
                      : "not-installed-badge"
                  }
                  onClick={() =>
                    props.onStatusFilter(
                      props.statusFilter === "notInstalled" ? "all" : "notInstalled",
                    )
                  }
                >
                  未安装 {notInstalledCount}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <div className="skills-list-scroll">
        {props.mode === "library" ? (
          <LibraryList
            rows={props.rows}
            agents={props.agents}
            filter={props.statusFilter}
            selectedName={props.selectedName}
            onOpen={props.onOpen}
            busy={props.busy}
            onInstallRow={props.onInstallRow}
            onExpectedRow={props.onExpectedRow}
            onDiffRow={props.onDiffRow}
            duplicateNames={props.duplicateNames}
          />
        ) : props.slot ? (
          <AgentSkillList
            agent={props.agent}
            slot={props.slot}
            groups={props.groups}
            filter={props.statusFilter}
            selectedSkill={props.selectedSkill}
            checkedSkills={props.checkedSkills}
            onToggleChecked={props.onToggleChecked}
            onOpenSkill={props.onOpenSkill}
            busy={props.busy}
            canTransfer={props.canTransfer}
            onImportNames={props.onImportNames}
            onCopyNames={props.onCopyNames}
            onMigrateNames={props.onMigrateNames}
            onDeleteNames={props.onDeleteNames}
            duplicateNames={props.duplicateNames}
          />
        ) : (
          <p className="empty">在左侧选择 Agent，或先到顶栏「设置」登记</p>
        )}
      </div>

      {props.mode === "agent" ? (
        <SkillBatchBar
          checkedCount={checkedCount}
          busy={props.busy}
          writable={props.slot?.writable ?? false}
          canTransfer={props.canTransfer}
          canImport={props.canImport}
          onImport={props.onImport}
          onCopy={() => props.onCopyNames(checkedNames)}
          onMigrate={() => props.onMigrateNames(checkedNames)}
          onDelete={() => props.onDeleteNames(checkedNames)}
          canDedupe={props.canDedupe}
          onDedupe={props.onDedupe}
          canCheckUpdates={props.canCheckUpdates}
          onCheckUpdates={props.onCheckUpdates}
          canUpgrade={props.canUpgrade}
          onUpgrade={props.onUpgrade}
        />
      ) : null}
    </section>
  );
}

function LibraryList({
  rows,
  agents,
  filter,
  selectedName,
  onOpen,
  busy,
  onInstallRow,
  onExpectedRow,
  onDiffRow,
  duplicateNames,
}: {
  rows: LibrarySkillRow[];
  agents: AgentScan[];
  filter: StatusFilter;
  selectedName: string | null;
  onOpen: (row: LibrarySkillRow) => void;
  busy: boolean;
  onInstallRow: (row: LibrarySkillRow) => void;
  onExpectedRow: (row: LibrarySkillRow) => void;
  onDiffRow: (row: LibrarySkillRow) => void;
  duplicateNames: Set<string>;
}) {
  const visible = rows
    .filter((row) => passesFilter(row.summarySource, row.name, filter, duplicateNames))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  if (visible.length === 0) {
    if (rows.length === 0) {
      return (
        <p className="empty">
          库里还没有 skill。从 Agent「收入库」，或把正文放进库的 skills/。
        </p>
      );
    }
    return <p className="empty">没有匹配的 skill。试试清空搜索或换筛选。</p>;
  }
  return (
    <ul className="skill-flat-list">
      {visible.map((row) => {
        const active = selectedName === row.name;
        const canInstall = agents.some(
          (agent) =>
            row.agentStatuses[agent.id] === "notInstalled" &&
            agent.slots.some((slot) => slot.writable),
        );
        const canDiff = agents.some(
          (agent) => row.agentStatuses[agent.id] === "modified",
        );
        const scope = expectedScopeChip(
          row.expectedAgents,
          (id) => agents.find((agent) => agent.id === id)?.displayName ?? id,
        );
        return (
          <li key={row.name} className="skill-flat-row">
            <button
              type="button"
              className={active ? "skill-row-btn selected" : "skill-row-btn"}
              onClick={() => onOpen(row)}
            >
              <span className="skill-row-main">
                <span className="skill-name">{row.name}</span>
                <span
                  className={`status-chip tone-${scope.tone}`}
                  title={scope.title}
                >
                  {scope.label}
                </span>
                <span className={`status-chip tone-${sourceTone(row.summarySource)}`}>
                  <span className="status-dot" aria-hidden />
                  {sourceLabel(row.summarySource)}
                </span>
                {duplicateNames.has(row.name) ? (
                  <span className="status-chip tone-warn">
                    <span className="status-dot" aria-hidden />
                    重复
                  </span>
                ) : null}
                {row.alsoReadCollision ? (
                  <span className="collision-mark">同名也会被读取</span>
                ) : null}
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
            </button>
            <div className="row-actions">
              {canInstall ? (
                <button
                  type="button"
                  className="btn ghost compact"
                  disabled={busy}
                  onClick={() => onInstallRow(row)}
                >
                  安装
                </button>
              ) : null}
              {canDiff ? (
                <button
                  type="button"
                  className="btn ghost compact"
                  disabled={busy}
                  onClick={() => onDiffRow(row)}
                >
                  差异
                </button>
              ) : null}
              <button
                type="button"
                className="btn ghost compact"
                disabled={busy}
                onClick={() => onExpectedRow(row)}
              >
                期望安装
              </button>
            </div>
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
  selectedSkill,
  checkedSkills,
  onToggleChecked,
  onOpenSkill,
  busy,
  canTransfer,
  onImportNames,
  onCopyNames,
  onMigrateNames,
  onDeleteNames,
  duplicateNames,
}: {
  agent: AgentScan | null;
  slot: SlotScan;
  groups: SkillGroup[];
  filter: StatusFilter;
  selectedSkill: SelectedSkill | null;
  checkedSkills: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onOpenSkill: (skill: SkillEntry, source: string) => void;
  busy: boolean;
  canTransfer: boolean;
  onImportNames: (names: string[]) => void;
  onCopyNames: (names: string[]) => void;
  onMigrateNames: (names: string[]) => void;
  onDeleteNames: (names: string[]) => void;
  duplicateNames: Set<string>;
}) {
  const [folded, setFolded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const group of groups) {
      next[group.source] = group.foldedByDefault;
    }
    setFolded(next);
    // Reset fold defaults when switching slots; keep user toggles across refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot.path]);

  const visibleGroups = groups
    .map((group) => ({
      group,
      skills: group.skills
        .filter((skill) =>
          passesFilter(group.source, skill.name, filter, duplicateNames),
        )
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .filter((item) => item.skills.length > 0);

  const totalVisible = visibleGroups.reduce((sum, item) => sum + item.skills.length, 0);

  return (
    <>
      {agent?.alsoReadsNote ? <p className="also-reads">{agent.alsoReadsNote}</p> : null}
      {totalVisible === 0 ? (
        <p className="empty">
          {groups.every((g) => g.skills.length === 0)
            ? "这个槽位还没有 skill。"
            : "没有匹配的 skill。试试清空搜索或换筛选。"}
        </p>
      ) : (
        <div className="skill-groups">
          {visibleGroups.map(({ group, skills }) => {
            const isFolded = folded[group.source] ?? group.foldedByDefault;
            return (
              <section key={group.source} className="skill-group">
                <button
                  type="button"
                  className="group-toggle"
                  aria-expanded={!isFolded}
                  onClick={() =>
                    setFolded((prev) => ({
                      ...prev,
                      [group.source]: !isFolded,
                    }))
                  }
                >
                  <span>{sourceLabel(group.source)}</span>
                  <span className="group-count">{skills.length}</span>
                  <span className="group-chevron" aria-hidden>
                    {isFolded ? "▸" : "▾"}
                  </span>
                </button>
                {isFolded ? null : (
                  <ul className="skill-flat-list">
                    {skills.map((skill) => {
                      const source = group.source;
                      const active = selectedSkill?.skill.name === skill.name;
                      const canSelect = source !== "notInstalled";
                      const showCheck = canSelect && (canTransfer || slot.writable);
                      const showActions = canSelect && source !== "notInstalled";
                      return (
                        <li key={`${source}-${skill.name}`} className="skill-flat-row">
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
                          ) : (
                            <span className="skill-check-spacer" />
                          )}
                          <button
                            type="button"
                            className={active ? "skill-row-btn selected" : "skill-row-btn"}
                            onClick={() => onOpenSkill(skill, source)}
                          >
                            <span className="skill-row-main">
                              <span className="skill-name">{skill.name}</span>
                              <span className={`status-chip tone-${sourceTone(source)}`}>
                                <span className="status-dot" aria-hidden />
                                {sourceLabel(source)}
                              </span>
                              {duplicateNames.has(skill.name) ? (
                                <span className="status-chip tone-warn">
                                  <span className="status-dot" aria-hidden />
                                  重复
                                </span>
                              ) : null}
                              {skill.alsoReadCollision ? (
                                <span className="collision-mark">同名也会被读取</span>
                              ) : null}
                            </span>
                          </button>
                          {showActions ? (
                            <div className="row-actions">
                              {source === "localOnly" ? (
                                <button
                                  type="button"
                                  className="btn ghost compact"
                                  disabled={busy}
                                  onClick={() => onImportNames([skill.name])}
                                >
                                  收入库
                                </button>
                              ) : null}
                              {canTransfer ? (
                                <>
                                  <button
                                    type="button"
                                    className="btn ghost compact"
                                    disabled={busy}
                                    onClick={() => onMigrateNames([skill.name])}
                                  >
                                    迁移
                                  </button>
                                  <button
                                    type="button"
                                    className="btn ghost compact"
                                    disabled={busy}
                                    onClick={() => onCopyNames([skill.name])}
                                  >
                                    复制
                                  </button>
                                </>
                              ) : null}
                              {slot.writable ? (
                                <button
                                  type="button"
                                  className="btn ghost danger compact"
                                  disabled={busy}
                                  onClick={() => onDeleteNames([skill.name])}
                                >
                                  删除
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
