import { useMemo, type RefObject } from "react";
import { MachineScopeMark } from "../ui/InstallScopeField";
import NameSearch from "../ui/NameSearch";
import { matchesNameQuery } from "../ui/nameQuery";
import RowMoreMenu, { type RowMenuItem } from "../ui/RowMoreMenu";
import {
  expectedScopeChip,
  primaryActionLabel,
  SCOPE_FILTER_OPTIONS,
  skillMatchesScopeFilter,
  sourceLabel,
  sourceStatusChip,
  sourceTone,
  useScopeChip,
} from "./labels";
import { writableNotInstalledSlots } from "./library";
import type {
  AgentScan,
  DuplicateGroup,
  DuplicateLocation,
  LibrarySkillRow,
  ScopeFilter,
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
  checkedSkills: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onToggleAllChecked: (names: string[], checked: boolean) => void;
  onInstallRow: (row: LibrarySkillRow) => void;
  onInstallNames: (names: string[]) => void;
  onDeleteNames: (names: string[]) => void;
  onExpectedRow: (row: LibrarySkillRow) => void;
  onMetaRow: (row: LibrarySkillRow) => void;
  onDiffRow: (row: LibrarySkillRow) => void;
};

type AgentProps = {
  mode: "agent";
  slot: SlotScan | null;
  agentSlots: { path: string; writable: boolean }[];
  onSelectSlot: (path: string) => void;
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
  onIgnoreNames: (names: string[]) => void;
  onUnignoreNames: (names: string[]) => void;
  onOpenDirectory: (name: string) => void;
  canOverwrite: boolean;
  canAdopt: boolean;
  onOverwrite: () => void;
  onAdopt: () => void;
  onDedupe: (names: string[]) => void;
  onCheckAllUpdates: () => void;
  canRepairLock: boolean;
  onRepairLock: () => void;
  missingLockNames: Set<string>;
  onRepairLockNames: (names: string[]) => void;
  onToggleAllChecked: (names: string[], checked: boolean) => void;
  canUpgrade: boolean;
  onUpgrade: () => void;
  upgradableNames: string[];
  onUpgradeNames: (names: string[]) => void;
  upgradePromptHidden: boolean;
  onDismissUpgradePrompt: () => void;
  emptyHint?: string;
};

type SharedProps = {
  contextTitle: string;
  nameQuery: string;
  onNameQuery: (query: string) => void;
  nameFilterRef: RefObject<HTMLInputElement | null>;
  statusFilter: StatusFilter;
  onStatusFilter: (filter: StatusFilter) => void;
  scopeFilter: ScopeFilter;
  onScopeFilter: (filter: ScopeFilter) => void;
  onImportAllLocal: () => void;
  onResetFilters: () => void;
  machineReady: boolean;
  machineName: string;
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
  /** Skill name → mark text. Agent view: only names installed in the open slots. */
  duplicateMarks: Map<string, string>;
};

type Props = SharedProps & (LibraryProps | AgentProps);

function passesFilter(
  source: string,
  skillName: string,
  filter: StatusFilter,
  duplicateNames: { has(name: string): boolean },
  ignored = false,
): boolean {
  if (filter === "ignored") {
    return ignored;
  }
  if (filter === "all") {
    return true;
  }
  if (filter === "duplicate") {
    return duplicateNames.has(skillName);
  }
  if (filter === "localOnly") {
    return source === "localOnly" && !ignored;
  }
  return source === filter;
}

function passesScope(
  skill: { scope?: string },
  filter: ScopeFilter,
  inLibrary: boolean,
): boolean {
  if (filter === "all") {
    return true;
  }
  if (!inLibrary) {
    return false;
  }
  return skillMatchesScopeFilter(skill, filter);
}

function sortedDuplicateLocations(locs: DuplicateLocation[]): DuplicateLocation[] {
  return [...locs].sort((a, b) => {
    if (a.agentId === "general" && b.agentId !== "general") {
      return -1;
    }
    if (b.agentId === "general" && a.agentId !== "general") {
      return 1;
    }
    const byName = a.agentDisplayName.localeCompare(b.agentDisplayName, "zh");
    if (byName !== 0) {
      return byName;
    }
    return a.slotPath.localeCompare(b.slotPath);
  });
}

/** Agents that also have this copy. `herePaths` are the slots open right now. */
export function duplicateMarkText(
  group: DuplicateGroup,
  herePaths: ReadonlySet<string>,
): string {
  const peers = group.locations.filter((loc) => !herePaths.has(loc.slotPath));
  const shown = peers.length > 0 ? peers : group.locations;
  const hereAgentIds = new Set(
    group.locations
      .filter((loc) => herePaths.has(loc.slotPath))
      .map((loc) => loc.agentId),
  );
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const loc of sortedDuplicateLocations(shown)) {
    const agent = loc.agentDisplayName.trim() || loc.agentId;
    const split =
      hereAgentIds.has(loc.agentId) ||
      shown.filter((item) => item.agentId === loc.agentId).length > 1;
    const label = split ? `${agent}（${shortSlotLabel(loc.slotPath)}）` : agent;
    if (seen.has(label)) {
      continue;
    }
    seen.add(label);
    labels.push(label);
  }
  if (labels.length === 0) {
    return "重复";
  }
  return peers.length > 0
    ? `与 ${labels.join("、")} 重复`
    : `重复 · ${labels.join("、")}`;
}

function installedDuplicateNames(
  rows: FlatRow[],
  marks: { has(name: string): boolean },
): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.source === "notInstalled" || !marks.has(row.skill.name)) {
      continue;
    }
    if (seen.has(row.skill.name)) {
      continue;
    }
    seen.add(row.skill.name);
    names.push(row.skill.name);
  }
  return names;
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

type TodoChip = {
  id: StatusFilter;
  label: string;
  count: number;
  tone: string;
};

export default function SkillListPane(props: Props) {
  const flatAgentRows =
    props.mode === "agent" ? flattenGroups(props.groups) : [];
  const agentDuplicateNames =
    props.mode === "agent"
      ? installedDuplicateNames(flatAgentRows, props.duplicateMarks)
      : [];

  const visibleLibraryRows =
    props.mode === "library"
      ? props.rows
          .filter(
            (row) =>
              passesFilter(
                row.summarySource,
                row.name,
                props.statusFilter,
                props.duplicateMarks,
              ) &&
              passesScope(row, props.scopeFilter, true) &&
              matchesNameQuery(row.name, row.description ?? "", props.nameQuery),
          )
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name))
      : [];

  const visibleNameSet =
    props.mode === "agent"
      ? new Set(
          flatAgentRows
            .filter(
              (row) =>
                passesFilter(
                  row.source,
                  row.skill.name,
                  props.statusFilter,
                  props.duplicateMarks,
                  Boolean(row.skill.ignored),
                ) &&
                passesScope(row.skill, props.scopeFilter, row.skill.inLibrary) &&
                matchesNameQuery(
                  row.skill.name,
                  row.skill.description ?? "",
                  props.nameQuery,
                ),
            )
            .map((row) => row.skill.name),
        )
      : new Set(visibleLibraryRows.map((row) => row.name));
  const checkedNames = Object.entries(props.checkedSkills)
    .filter(([name, on]) => on && visibleNameSet.has(name))
    .map(([name]) => name);
  const checkedCount = checkedNames.length;
  const libraryInstallableNames =
    props.mode === "library"
      ? visibleLibraryRows
          .filter(
            (row) => writableNotInstalledSlots(props.agents, row.name).length > 0,
          )
          .map((row) => row.name)
      : [];
  const librarySelectableNames =
    props.mode === "library" ? visibleLibraryRows.map((row) => row.name) : [];
  const checkedLibraryInstallable = checkedNames.filter((name) =>
    libraryInstallableNames.includes(name),
  );
  const checkedLibraryNames = checkedNames.filter((name) =>
    librarySelectableNames.includes(name),
  );
  const checkedDuplicateNames =
    props.mode === "agent"
      ? checkedNames.filter((name) => agentDuplicateNames.includes(name))
      : [];

  const todoChips = useMemo(() => {
    const chips: TodoChip[] = [];
    if (props.mode === "library") {
      const namedRows = props.rows.filter(
        (row) =>
          passesScope(row, props.scopeFilter, true) &&
          matchesNameQuery(row.name, row.description ?? "", props.nameQuery),
      );
      const counts = countBySource(namedRows.map((row) => row.summarySource));
      pushChip(chips, "notInstalled", "未安装", counts.notInstalled, "miss");
      pushChip(chips, "modified", "有改动", counts.modified, "warn");
      pushChip(chips, "localOnly", "未入库", counts.localOnly, "local");
      pushChip(chips, "upgradable", "可升级", counts.upgradable, "upgrade");
      const libraryDupCount = namedRows.filter((row) =>
        props.duplicateMarks.has(row.name),
      ).length;
      if (libraryDupCount > 0 || props.statusFilter === "duplicate") {
        chips.push({
          id: "duplicate",
          label: "重复",
          count: libraryDupCount,
          tone: "warn",
        });
      }
      return keepVisibleChips(chips, props.statusFilter);
    }
    const namedRows = flatAgentRows.filter(
      (row) =>
        passesScope(row.skill, props.scopeFilter, row.skill.inLibrary) &&
        matchesNameQuery(
          row.skill.name,
          row.skill.description ?? "",
          props.nameQuery,
        ),
    );
    const counts = countBySource(namedRows.map((row) => row.source));
    counts.localOnly = namedRows.filter(
      (row) => row.source === "localOnly" && !row.skill.ignored,
    ).length;
    const ignoredCount = namedRows.filter((row) => row.skill.ignored).length;
    pushChip(chips, "notInstalled", "未安装", counts.notInstalled, "miss");
    pushChip(chips, "modified", "有改动", counts.modified, "warn");
    pushChip(chips, "localOnly", "未入库", counts.localOnly, "local");
    pushChip(chips, "ignored", "已忽略", ignoredCount, "neutral");
    pushChip(chips, "upgradable", "可升级", counts.upgradable, "upgrade");
    pushChip(chips, "external", "npx 安装", counts.external, "ext");
    const namedDuplicateCount = installedDuplicateNames(
      namedRows,
      props.duplicateMarks,
    ).length;
    if (namedDuplicateCount > 0 || props.statusFilter === "duplicate") {
      chips.push({
        id: "duplicate",
        label: "重复",
        count: namedDuplicateCount,
        tone: "warn",
      });
    }
    return keepVisibleChips(chips, props.statusFilter);
  }, [flatAgentRows, props]);

  const missingLockCount =
    props.mode === "agent" ? props.missingLockNames.size : 0;

  const maintenanceItems: RowMenuItem[] = [];
  maintenanceItems.push({
    id: "import-all",
    label: "收入库（全部未入库）",
    onSelect: props.onImportAllLocal,
    disabled: props.busy,
  });
  if (props.mode === "agent") {
    if (agentDuplicateNames.length > 0) {
      maintenanceItems.push({
        id: "dedupe-all",
        label: `清理重复 ${agentDuplicateNames.length}`,
        onSelect: () => props.onDedupe(agentDuplicateNames),
        disabled: props.busy,
      });
    }
    if (props.canRepairLock) {
      maintenanceItems.push({
        id: "repair-lock",
        label: `补上安装记录${missingLockCount > 0 ? ` ${missingLockCount}` : ""}`,
        onSelect: props.onRepairLock,
        disabled: props.busy,
      });
    }
  }

  const showMatrixLegend =
    props.mode === "library" && props.agents.length > 0;

  return (
    <section className="skills-list-pane">
      <div className="skills-command">
        <div className="list-toolbar-main">
          <div className="list-context">
            <h2 className="list-context-title">{props.contextTitle}</h2>
            {props.mode === "agent" && props.slot ? (
              props.agentSlots.length > 1 ? (
                <select
                  className="status-select slot-switch"
                  value={
                    props.slot &&
                    props.agentSlots.some((slot) => slot.path === props.slot?.path)
                      ? props.slot.path
                      : ""
                  }
                  aria-label="技能目录"
                  title={props.slot.path || "全部目录"}
                  onChange={(event) => props.onSelectSlot(event.target.value)}
                >
                  <option value="">全部</option>
                  {props.agentSlots.map((slot) => (
                    <option key={slot.path} value={slot.path} title={slot.path}>
                      {shortSlotLabel(slot.path)}
                      {slot.writable ? "" : " · 只读"}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="list-context-path" title={props.slot.path}>
                  {props.slot.path}
                  {props.slot.writable ? "" : " · 只读"}
                </div>
              )
            ) : (
              <div className="list-context-path">库里的 skill，再安装到各个 Agent</div>
            )}
          </div>

          <div className="list-toolbar-row">
            <NameSearch
              inputRef={props.nameFilterRef}
              applied={props.nameQuery}
              onApply={props.onNameQuery}
              onReset={props.onResetFilters}
              placeholder="搜索名称或说明"
              label="搜索名称或说明"
            />
            <select
              className="status-select toolbar-select"
              value={props.scopeFilter}
              onChange={(event) =>
                props.onScopeFilter(event.target.value as ScopeFilter)
              }
              aria-label="用途标记筛选"
            >
              {SCOPE_FILTER_OPTIONS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
            <div className="list-toolbar-trailing">
              {props.mode === "agent" ? (
                <button
                  type="button"
                  className="btn ghost compact"
                  disabled={props.busy}
                  onClick={props.onCheckAllUpdates}
                >
                  检查更新
                </button>
              ) : null}
              <RowMoreMenu
                items={maintenanceItems}
                disabled={props.busy}
                label="更多"
              />
            </div>
          </div>

          {todoChips.length > 0 || missingLockCount > 0 ? (
            <div className="todo-chip-row" aria-label="待办筛选">
              <div className="todo-chip-filters">
                {todoChips.map((chip) => {
                  const active = props.statusFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      className={
                        active
                          ? `todo-chip tone-${chip.tone} current`
                          : `todo-chip tone-${chip.tone}`
                      }
                      title={`筛选：${chip.label}`}
                      onClick={() =>
                        props.onStatusFilter(
                          props.statusFilter === chip.id ? "all" : chip.id,
                        )
                      }
                    >
                      {chip.label} {chip.count}
                    </button>
                  );
                })}
              </div>
              {props.mode === "agent" && missingLockCount > 0 ? (
                <button
                  type="button"
                  className="todo-action warn"
                  disabled={props.busy}
                  title="这些 skill 像是工具装的，但锁文件里没有记录。可合并对端锁，或用 CLI 按名安装。"
                  onClick={props.onRepairLock}
                >
                  补上安装记录 {missingLockCount}
                </button>
              ) : null}
            </div>
          ) : null}

          {showMatrixLegend ? (
            <div className="matrix-legend" aria-label="各 Agent 状态图例">
              <span className="matrix-legend-label">各 Agent</span>
              <span className="matrix-legend-item">
                <span className="matrix-dot tone-ok" aria-hidden />
                一致
              </span>
              <span className="matrix-legend-item">
                <span className="matrix-dot tone-warn" aria-hidden />
                有改动
              </span>
              <span className="matrix-legend-item">
                <span className="matrix-dot tone-miss" aria-hidden />
                未安装
              </span>
              <span className="matrix-legend-item">
                <span className="matrix-dot tone-upgrade" aria-hidden />
                可升级
              </span>
              <span className="matrix-legend-item">
                <span className="matrix-dot tone-neutral" aria-hidden />
                未出现
              </span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="skills-list-scroll">
        {props.mode === "library" ? (
          props.rows.length === 0 ? (
            <p className="empty empty-hero">
              库里还没有 skill。
              <span className="empty-sub">
                从某个 Agent 「收入库」，或把文件夹放进库的 skills/ 目录。
              </span>
            </p>
          ) : visibleLibraryRows.length === 0 ? (
            <p className="empty">没有匹配的 skill。试试重置或换筛选。</p>
          ) : (
            <LibraryList
              rows={visibleLibraryRows}
              agents={props.agents}
              selectedName={props.selectedName}
              onOpen={props.onOpen}
              busy={props.busy}
              checkedSkills={props.checkedSkills}
              onToggleChecked={props.onToggleChecked}
              onToggleAllChecked={props.onToggleAllChecked}
              selectableNames={librarySelectableNames}
              installableNames={libraryInstallableNames}
              onInstallRow={props.onInstallRow}
              onDeleteNames={props.onDeleteNames}
              onExpectedRow={props.onExpectedRow}
              machineReady={props.machineReady}
              machineName={props.machineName}
              onSetInstallScope={props.onSetInstallScope}
              onMetaRow={props.onMetaRow}
              onDiffRow={props.onDiffRow}
              duplicateMarks={props.duplicateMarks}
            />
          )
        ) : props.slot ? (
          <AgentSkillList
            key={props.slot.path}
            slot={props.slot}
            groups={props.groups}
            filter={props.statusFilter}
            scopeFilter={props.scopeFilter}
            selectedSkill={props.selectedSkill}
            checkedSkills={props.checkedSkills}
            onToggleChecked={props.onToggleChecked}
            onToggleAllChecked={props.onToggleAllChecked}
            onOpenSkill={props.onOpenSkill}
            busy={props.busy}
            canTransfer={props.canTransfer}
            onImportNames={props.onImportNames}
            onCopyNames={props.onCopyNames}
            onMigrateNames={props.onMigrateNames}
            onDeleteNames={props.onDeleteNames}
            onIgnoreNames={props.onIgnoreNames}
            onUnignoreNames={props.onUnignoreNames}
            onOpenDirectory={props.onOpenDirectory}
            machineReady={props.machineReady}
            machineName={props.machineName}
            onSetInstallScope={props.onSetInstallScope}
            nameQuery={props.nameQuery}
            duplicateMarks={props.duplicateMarks}
            onDedupe={props.onDedupe}
            missingLockNames={props.missingLockNames}
            onRepairLockName={(name) => props.onRepairLockNames([name])}
            onUpgradeNames={props.onUpgradeNames}
          />
        ) : (
          <p className="empty">
            {props.emptyHint ?? "在左侧选择 Agent，或先到顶栏设置登记"}
          </p>
        )}
      </div>

      {props.mode === "library" ? (
        <SkillBatchBar
          checkedCount={checkedLibraryNames.length}
          busy={props.busy}
          canInstall={checkedLibraryInstallable.length > 0}
          onInstall={() => props.onInstallNames(checkedLibraryInstallable)}
          canDeleteLibrary={checkedLibraryNames.length > 0}
          onDeleteLibrary={() => props.onDeleteNames(checkedLibraryNames)}
        />
      ) : (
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
          canOverwrite={props.canOverwrite}
          onOverwrite={props.onOverwrite}
          canAdopt={props.canAdopt}
          onAdopt={props.onAdopt}
          canUpgrade={props.canUpgrade}
          onUpgrade={props.onUpgrade}
          upgradableCount={
            props.upgradePromptHidden ? 0 : props.upgradableNames.length
          }
          onUpgradeAll={() => props.onUpgradeNames(props.upgradableNames)}
          onDismissUpgradeAll={props.onDismissUpgradePrompt}
          canDedupe={checkedDuplicateNames.length > 0}
          onDedupe={() => props.onDedupe(checkedDuplicateNames)}
        />
      )}
    </section>
  );
}

function countBySource(sources: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const source of sources) {
    counts[source] = (counts[source] ?? 0) + 1;
  }
  return counts;
}

function pushChip(
  chips: TodoChip[],
  id: StatusFilter,
  label: string,
  count: number | undefined,
  tone: string,
) {
  chips.push({ id, label, count: count ?? 0, tone });
}

function keepVisibleChips(chips: TodoChip[], statusFilter: StatusFilter): TodoChip[] {
  return chips.filter((chip) => chip.count > 0 || chip.id === statusFilter);
}

function LibraryList({
  rows,
  agents,
  selectedName,
  onOpen,
  busy,
  checkedSkills,
  onToggleChecked,
  onToggleAllChecked,
  selectableNames,
  installableNames,
  onInstallRow,
  onDeleteNames,
  onExpectedRow,
  machineReady,
  machineName,
  onSetInstallScope,
  onMetaRow,
  onDiffRow,
  duplicateMarks,
}: {
  rows: LibrarySkillRow[];
  agents: AgentScan[];
  selectedName: string | null;
  onOpen: (row: LibrarySkillRow) => void;
  busy: boolean;
  checkedSkills: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onToggleAllChecked: (names: string[], checked: boolean) => void;
  selectableNames: string[];
  installableNames: string[];
  onInstallRow: (row: LibrarySkillRow) => void;
  onDeleteNames: (names: string[]) => void;
  onExpectedRow: (row: LibrarySkillRow) => void;
  machineReady: boolean;
  machineName: string;
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
  onMetaRow: (row: LibrarySkillRow) => void;
  onDiffRow: (row: LibrarySkillRow) => void;
  duplicateMarks: Map<string, string>;
}) {
  const checkedSelectable = selectableNames.filter((name) => checkedSkills[name]);
  const allChecked =
    selectableNames.length > 0 &&
    checkedSelectable.length === selectableNames.length;
  const someChecked =
    checkedSelectable.length > 0 &&
    checkedSelectable.length < selectableNames.length;

  return (
    <>
      {selectableNames.length > 0 ? (
        <label className="list-select-all">
          <input
            type="checkbox"
            checked={allChecked}
            ref={(el) => {
              if (el) {
                el.indeterminate = someChecked;
              }
            }}
            onChange={(event) =>
              onToggleAllChecked(selectableNames, event.target.checked)
            }
          />
          <span>全选当前列表（{selectableNames.length}）</span>
        </label>
      ) : null}
      <ul className="skill-flat-list">
        {rows.map((row) => {
          const active = selectedName === row.name;
          const canInstall = installableNames.includes(row.name);
          const canDiff = agents.some(
            (agent) => row.agentStatuses[agent.id] === "modified",
          );
          const scope = expectedScopeChip(
            row.expectedAgents,
            (id) => agents.find((agent) => agent.id === id)?.displayName ?? id,
          );
          const useScope = useScopeChip(row);
          const statusChip = sourceStatusChip(row.summarySource);
          const rowMetaTitle = [useScope?.title, scope?.title]
            .filter(Boolean)
            .join(" · ");
          const primary =
            canInstall
              ? "安装"
              : canDiff
                ? "差异"
                : primaryActionLabel(row.summarySource);
          const duplicateMark = duplicateMarks.get(row.name);
          const moreItems: RowMenuItem[] = [
            {
              id: "meta",
              label: "用途标记",
              onSelect: () => onMetaRow(row),
              disabled: busy,
            },
            {
              id: "expected",
              label: "安装目标",
              onSelect: () => onExpectedRow(row),
              disabled: busy,
            },
            ...scopeMenuItems(row.expectedMachines, machineReady, busy, (scope) =>
              onSetInstallScope(row.name, row.expectedAgents, scope),
            ),
            {
              id: "delete",
              label: "从库删除",
              onSelect: () => onDeleteNames([row.name]),
              disabled: busy,
              danger: true,
            },
          ];
          if (canInstall && primary !== "安装") {
            moreItems.unshift({
              id: "install",
              label: "安装",
              onSelect: () => onInstallRow(row),
              disabled: busy,
            });
          }
          if (canDiff && primary !== "差异") {
            moreItems.unshift({
              id: "diff",
              label: "差异",
              onSelect: () => onDiffRow(row),
              disabled: busy,
            });
          }
          return (
            <li key={row.name} className="skill-flat-row">
              <label className="skill-check">
                <input
                  type="checkbox"
                  checked={checkedSkills[row.name] ?? false}
                  onChange={(event) =>
                    onToggleChecked(row.name, event.target.checked)
                  }
                />
              </label>
              <button
                type="button"
                className={active ? "skill-row-btn selected" : "skill-row-btn"}
                title={rowMetaTitle || undefined}
                onClick={() => onOpen(row)}
              >
                <span className="skill-row-main">
                  <span className="skill-name">{row.name}</span>
                  {statusChip ? (
                    <span className={`status-chip tone-${statusChip.tone}`}>
                      <span className="status-dot" aria-hidden />
                      {statusChip.label}
                    </span>
                  ) : null}
                  {duplicateMark ? (
                    <span className="row-mark" title={duplicateMark}>
                      {duplicateMark}
                    </span>
                  ) : null}
                  {row.alsoReadCollision ? (
                    <span className="row-mark" title="同名冲突">
                      冲突
                    </span>
                  ) : null}
                  <MachineScopeMark
                    machines={row.expectedMachines}
                    machineName={machineName}
                  />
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
                {primary === "安装" ? (
                  <button
                    type="button"
                    className="btn secondary compact"
                    disabled={busy}
                    onClick={() => onInstallRow(row)}
                  >
                    安装
                  </button>
                ) : null}
                {primary === "差异" ? (
                  <button
                    type="button"
                    className="btn secondary compact"
                    disabled={busy}
                    onClick={() => onDiffRow(row)}
                  >
                    差异
                  </button>
                ) : null}
                <RowMoreMenu items={moreItems} disabled={busy} />
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function AgentSkillList({
  slot,
  groups,
  filter,
  scopeFilter,
  selectedSkill,
  checkedSkills,
  onToggleChecked,
  onToggleAllChecked,
  onOpenSkill,
  busy,
  canTransfer,
  onImportNames,
  onCopyNames,
  onMigrateNames,
  onDeleteNames,
  onIgnoreNames,
  onUnignoreNames,
  onOpenDirectory,
  machineReady,
  machineName,
  onSetInstallScope,
  nameQuery,
  duplicateMarks,
  onDedupe,
  missingLockNames,
  onRepairLockName,
  onUpgradeNames,
}: {
  slot: SlotScan;
  groups: SkillGroup[];
  filter: StatusFilter;
  scopeFilter: ScopeFilter;
  selectedSkill: SelectedSkill | null;
  checkedSkills: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onToggleAllChecked: (names: string[], checked: boolean) => void;
  onOpenSkill: (skill: SkillEntry, source: string) => void;
  busy: boolean;
  canTransfer: boolean;
  onImportNames: (names: string[]) => void;
  onCopyNames: (names: string[]) => void;
  onMigrateNames: (names: string[]) => void;
  onDeleteNames: (names: string[]) => void;
  onIgnoreNames: (names: string[]) => void;
  onUnignoreNames: (names: string[]) => void;
  onOpenDirectory: (name: string) => void;
  machineReady: boolean;
  machineName: string;
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
  nameQuery: string;
  duplicateMarks: Map<string, string>;
  onDedupe: (names: string[]) => void;
  missingLockNames: Set<string>;
  onRepairLockName: (name: string) => void;
  onUpgradeNames: (names: string[]) => void;
}) {
  const rows = flattenGroups(groups).filter(
    (row) =>
      passesFilter(
        row.source,
        row.skill.name,
        filter,
        duplicateMarks,
        Boolean(row.skill.ignored),
      ) &&
      passesScope(row.skill, scopeFilter, row.skill.inLibrary) &&
      matchesNameQuery(row.skill.name, row.skill.description ?? "", nameQuery),
  );
  const selectableNames = rows
    .filter((row) => row.source !== "notInstalled" && (canTransfer || slot.writable))
    .map((row) => row.skill.name);
  const checkedSelectable = selectableNames.filter((name) => checkedSkills[name]);
  const allChecked =
    selectableNames.length > 0 && checkedSelectable.length === selectableNames.length;
  const someChecked =
    checkedSelectable.length > 0 && checkedSelectable.length < selectableNames.length;

  return (
    <>
      {rows.length === 0 ? (
        <p className="empty">
          {groups.every((g) => g.skills.length === 0)
            ? "这个 Agent 里还没有 skill。"
            : "没有匹配的 skill。试试重置或换筛选。"}
        </p>
      ) : (
        <>
          {selectableNames.length > 0 ? (
            <label className="list-select-all">
              <input
                type="checkbox"
                checked={allChecked}
                ref={(el) => {
                  if (el) {
                    el.indeterminate = someChecked;
                  }
                }}
                onChange={(event) =>
                  onToggleAllChecked(selectableNames, event.target.checked)
                }
              />
              <span>全选当前列表（{selectableNames.length}）</span>
            </label>
          ) : null}
          <ul className="skill-flat-list">
            {rows.map(({ skill, source }) => {
              const active = selectedSkill?.skill.name === skill.name;
              const canSelect = source !== "notInstalled";
              const showCheck = canSelect && (canTransfer || slot.writable);
              const missingLock = missingLockNames.has(skill.name);
              const useScope = skill.inLibrary ? useScopeChip(skill) : null;
              const statusChip = sourceStatusChip(source);
              const primary = primaryActionLabel(source);
              const duplicateMark =
                source === "notInstalled" ? undefined : duplicateMarks.get(skill.name);
              const moreItems: RowMenuItem[] = [];
              if (source !== "notInstalled") {
                moreItems.push({
                  id: "reveal",
                  label: "打开目录",
                  onSelect: () => onOpenDirectory(skill.name),
                  disabled: busy,
                });
              }
              if (missingLock) {
                moreItems.push({
                  id: "repair",
                  label: "补上安装记录",
                  onSelect: () => onRepairLockName(skill.name),
                  disabled: busy,
                });
              }
              if (source === "localOnly" && !skill.ignored && primary !== "收入库") {
                moreItems.push({
                  id: "import",
                  label: "收入库",
                  onSelect: () => onImportNames([skill.name]),
                  disabled: busy,
                });
              }
              if (source === "localOnly" && !skill.ignored) {
                moreItems.push({
                  id: "ignore",
                  label: "忽略",
                  onSelect: () => onIgnoreNames([skill.name]),
                  disabled: busy,
                });
              }
              if (skill.inLibrary) {
                moreItems.push(
                  ...scopeMenuItems(skill.expectedMachines, machineReady, busy, (scope) =>
                    onSetInstallScope(skill.name, skill.expectedAgents, scope),
                  ),
                );
              }
              if (skill.ignored) {
                moreItems.push({
                  id: "unignore",
                  label: "取消忽略",
                  onSelect: () => onUnignoreNames([skill.name]),
                  disabled: busy,
                });
              }
              if (canTransfer) {
                moreItems.push(
                  {
                    id: "migrate",
                    label: "迁移",
                    onSelect: () => onMigrateNames([skill.name]),
                    disabled: busy,
                  },
                  {
                    id: "copy",
                    label: "复制",
                    onSelect: () => onCopyNames([skill.name]),
                    disabled: busy,
                  },
                );
              }
              if (slot.writable && canSelect) {
                moreItems.push({
                  id: "delete",
                  label: "删除",
                  onSelect: () => onDeleteNames([skill.name]),
                  disabled: busy,
                  danger: true,
                });
              }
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
                    title={useScope?.title || undefined}
                    onClick={() => onOpenSkill(skill, source)}
                  >
                    <span className="skill-row-main">
                      <span className="skill-name">{skill.name}</span>
                      {statusChip ? (
                        <span className={`status-chip tone-${statusChip.tone}`}>
                          <span className="status-dot" aria-hidden />
                          {statusChip.label}
                        </span>
                      ) : null}
                      {missingLock ? (
                        <span
                          className="row-mark"
                          title="像是工具装的，但锁文件里没有记录"
                        >
                          缺锁
                        </span>
                      ) : null}
                      {skill.ignored ? (
                        <span className="row-mark" title="已忽略，不计入未入库">
                          已忽略
                        </span>
                      ) : null}
                      {skill.inLibrary ? (
                        <MachineScopeMark
                          machines={skill.expectedMachines}
                          machineName={machineName}
                        />
                      ) : null}
                      {duplicateMark ? (
                        <span className="row-mark" title={duplicateMark}>
                          {duplicateMark}
                        </span>
                      ) : null}
                      {skill.alsoReadCollision ? (
                        <span className="row-mark" title="同名冲突">
                          冲突
                        </span>
                      ) : null}
                    </span>
                  </button>
                  <div className="row-actions">
                    {duplicateMark ? (
                      <button
                        type="button"
                        className="btn secondary compact"
                        disabled={busy}
                        onClick={() => onDedupe([skill.name])}
                      >
                        去重
                      </button>
                    ) : null}
                    {primary === "收入库" && !skill.ignored ? (
                      <button
                        type="button"
                        className="btn secondary compact"
                        disabled={busy}
                        onClick={() => onImportNames([skill.name])}
                      >
                        收入库
                      </button>
                    ) : null}
                    {skill.ignored ? (
                      <button
                        type="button"
                        className="btn secondary compact"
                        disabled={busy}
                        onClick={() => onUnignoreNames([skill.name])}
                      >
                        取消忽略
                      </button>
                    ) : null}
                    {primary === "升级" ? (
                      <button
                        type="button"
                        className="btn primary compact"
                        disabled={busy}
                        onClick={() => onUpgradeNames([skill.name])}
                      >
                        升级
                      </button>
                    ) : null}
                    {primary === "差异" ? (
                      <button
                        type="button"
                        className="btn secondary compact"
                        disabled={busy}
                        onClick={() => onOpenSkill(skill, source)}
                      >
                        差异
                      </button>
                    ) : null}
                    {primary === "安装" && slot.writable ? (
                      <button
                        type="button"
                        className="btn secondary compact"
                        disabled={busy}
                        onClick={() => onOpenSkill(skill, source)}
                      >
                        安装
                      </button>
                    ) : null}
                    <RowMoreMenu items={moreItems} disabled={busy} />
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}

function scopeMenuItems(
  machines: string[],
  machineReady: boolean,
  busy: boolean,
  onSet: (scope: "all" | "machine") => void,
): RowMenuItem[] {
  if (machines.length > 0) {
    return [
      {
        id: "scope-all",
        label: "改为全部机器",
        onSelect: () => onSet("all"),
        disabled: busy,
      },
    ];
  }
  return [
    {
      id: "scope-machine",
      label: "只在当前机器",
      onSelect: () => onSet("machine"),
      disabled: busy || !machineReady,
    },
  ];
}

function shortSlotLabel(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length <= 2) {
    return path;
  }
  return `…/${parts.slice(-2).join("/")}`;
}
