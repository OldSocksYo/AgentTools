import { useMemo, useState, type RefObject } from "react";
import NameSearch from "../ui/NameSearch";
import PathReveal from "../ui/PathReveal";
import { matchesNameQuery, nameQueryMatchReason } from "../ui/nameQuery";
import { listEmptyCopy, listEmptyKind } from "../ui/listEmpty";
import RowMoreMenu, {
  RowContextMenu,
  type RowMenuItem,
} from "../ui/RowMoreMenu";
import { shortPath, shortPaths } from "../ui/shortPath";
import {
  SCOPE_FILTER_OPTIONS,
  skillMatchesScopeFilter,
  sourceStatusChip,
  useScopeChip,
} from "./labels";
import { writableNotInstalledSlots } from "./library";
import { parseSkillRowKey, skillRowKey } from "./rowKey";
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
import CliResultBanner from "./CliResultBanner";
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
  onCheckAllUpdates: () => void;
  onCreateBlank: () => void;
  onImportZip: () => void;
  onExportZip: (names: string[]) => void;
  onOpenLibrary: () => void;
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
  onInstallSkill: (skill: SkillEntry, source: string) => void;
  onDiffSkill: (skill: SkillEntry, source: string) => void;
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
  onOpenDirectory: (name: string, slotPath?: string) => void;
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
  starredOnly: boolean;
  onStarredOnly: (on: boolean) => void;
  onToggleStarred: (name: string, starred: boolean) => void;
  onImportAllLocal: () => void;
  machineReady: boolean;
  onToggleSidebar?: () => void;
  machineName: string;
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
  /** Skill name → mark text. Agent view: only names installed in the open slots. */
  duplicateMarks: Map<string, string>;
  multiInstallMarks?: Map<string, string>;
  loading: boolean;
  registeredCount: number;
  onEmptyAction?: () => void;
  cliWarnings: string[];
  cliMessage: string | null;
  onDismissCliResult: () => void;
};

type Props = SharedProps & (LibraryProps | AgentProps);

function passesFilter(
  source: string,
  skillName: string,
  filter: StatusFilter,
  duplicateNames: { has(name: string): boolean },
  ignored = false,
  multiInstallNames: { has(name: string): boolean } = { has: () => false },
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
  if (filter === "multiInstall") {
    return multiInstallNames.has(skillName);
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

/** Short chip for list rows; full sentence stays in `title`. */
export function duplicateMarkChip(group: DuplicateGroup): {
  short: string;
  tone: string;
} {
  if (group.kind === "multiInstall") {
    return { short: "多处", tone: "neutral" };
  }
  return { short: "重复", tone: "warn" };
}

/** Agents that also have this copy. `herePaths` are the slots open right now. */
export function duplicateMarkText(
  group: DuplicateGroup,
  herePaths: ReadonlySet<string>,
): string {
  const relation = group.kind === "multiInstall" ? "多处安装" : "重复";
  const peers = group.locations.filter((loc) => !herePaths.has(loc.slotPath));
  const shown = peers.length > 0 ? peers : group.locations;
  const hereAgentIds = new Set(
    group.locations
      .filter((loc) => herePaths.has(loc.slotPath))
      .map((loc) => loc.agentId),
  );
  const pathLabels = shortPaths(shown.map((loc) => loc.slotPath));
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const loc of sortedDuplicateLocations(shown)) {
    const agent = loc.agentDisplayName.trim() || loc.agentId;
    const split =
      hereAgentIds.has(loc.agentId) ||
      shown.filter((item) => item.agentId === loc.agentId).length > 1;
    const label = split
      ? `${agent}（${pathLabels.get(loc.slotPath) ?? loc.slotPath}）`
      : agent;
    if (seen.has(label)) {
      continue;
    }
    seen.add(label);
    labels.push(label);
  }
  if (labels.length === 0) {
    return relation;
  }
  return peers.length > 0
    ? `与 ${labels.join("、")}${relation === "重复" ? " 重复" : " 多处安装"}`
    : `${relation} · ${labels.join("、")}`;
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
  rows.sort((a, b) => compareSkillOrder(a.skill, b.skill));
  return rows;
}

/** Starred first, then newest SKILL.md mtime, then name. */
function compareSkillOrder(
  a: { name: string; starred?: boolean; modifiedAtMs?: number },
  b: { name: string; starred?: boolean; modifiedAtMs?: number },
): number {
  const aStar = Boolean(a.starred);
  const bStar = Boolean(b.starred);
  if (aStar !== bStar) {
    return aStar ? -1 : 1;
  }
  const aTime = a.modifiedAtMs ?? 0;
  const bTime = b.modifiedAtMs ?? 0;
  if (aTime !== bTime) {
    return bTime - aTime;
  }
  return a.name.localeCompare(b.name);
}

type TodoChip = {
  id: StatusFilter;
  label: string;
  count: number;
  tone: string;
};

export default function SkillListPane(props: Props) {
  const agentSlotsForLabels =
    props.mode === "agent" ? props.agentSlots : null;
  const agentSlotLabels = useMemo(
    () =>
      agentSlotsForLabels
        ? shortPaths(agentSlotsForLabels.map((slot) => slot.path))
        : new Map<string, string>(),
    [agentSlotsForLabels],
  );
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
                false,
                props.multiInstallMarks ?? new Map(),
              ) &&
              passesScope(row, props.scopeFilter, true) &&
              (!props.starredOnly || Boolean(row.starred)) &&
              matchesNameQuery(row.name, row.description ?? "", props.nameQuery),
          )
          .slice()
          .sort(compareSkillOrder)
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
                  props.multiInstallMarks ?? new Map(),
                ) &&
                passesScope(row.skill, props.scopeFilter, row.skill.inLibrary) &&
                (!props.starredOnly || Boolean(row.skill.starred)) &&
                matchesNameQuery(
                  row.skill.name,
                  row.skill.description ?? "",
                  props.nameQuery,
                ),
            )
            .map((row) => skillRowKey(row.skill.name, row.skill.slotPath)),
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
      ? [
          ...new Set(
            checkedNames
              .map((key) => parseSkillRowKey(key).name)
              .filter((name) => agentDuplicateNames.includes(name)),
          ),
        ]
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
      const libraryMultiCount = namedRows.filter((row) =>
        (props.multiInstallMarks ?? new Map()).has(row.name),
      ).length;
      if (libraryMultiCount > 0 || props.statusFilter === "multiInstall") {
        chips.push({
          id: "multiInstall",
          label: "多处安装",
          count: libraryMultiCount,
          tone: "neutral",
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
    const namedMultiCount = installedDuplicateNames(
      namedRows,
      props.multiInstallMarks ?? new Map(),
    ).length;
    if (namedMultiCount > 0 || props.statusFilter === "multiInstall") {
      chips.push({
        id: "multiInstall",
        label: "多处安装",
        count: namedMultiCount,
        tone: "neutral",
      });
    }
    return keepVisibleChips(chips, props.statusFilter);
  }, [flatAgentRows, props]);

  const missingLockCount =
    props.mode === "agent" ? props.missingLockNames.size : 0;

  const starredCount =
    props.mode === "library"
      ? props.rows.filter((row) => row.starred).length
      : flatAgentRows.filter((row) => row.skill.starred).length;

  const maintenanceItems: RowMenuItem[] = [];
  maintenanceItems.push({
    id: "import-all",
    label: "收入库（全部未入库）",
    onSelect: props.onImportAllLocal,
    disabled: props.busy,
  });
  if (props.mode === "library") {
    maintenanceItems.push({
      id: "open-library",
      label: "打开库目录",
      onSelect: props.onOpenLibrary,
      disabled: props.busy,
    });
    maintenanceItems.push({
      id: "import-zip",
      label: "导入 zip",
      onSelect: props.onImportZip,
      disabled: props.busy,
    });
    maintenanceItems.push({
      id: "export-zip",
      label: "导出 zip",
      onSelect: () => props.onExportZip(props.rows.map((row) => row.name)),
      disabled: props.busy || props.rows.length === 0,
    });
  }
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

  return (
    <section className="skills-list-pane">
      <div className="skills-command">
        <div className="list-toolbar-main">
          <div className="list-context">
            {props.onToggleSidebar ? (
              <button
                type="button"
                className="btn ghost compact sidebar-toggle"
                onClick={props.onToggleSidebar}
              >
                空间
              </button>
            ) : null}
            <h2 className="list-context-title">{props.contextTitle}</h2>
            {props.mode === "agent" && props.slot ? (
              <>
                {props.agentSlots.length > 1 ? (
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
                        {agentSlotLabels.get(slot.path) ?? shortPath(slot.path)}
                        {slot.writable ? "" : " · 只读"}
                      </option>
                    ))}
                  </select>
                ) : null}
                {props.slot.path ? (
                  <PathReveal
                    path={props.slot.path}
                    suffix={props.slot.writable ? "" : " · 只读"}
                  />
                ) : null}
              </>
            ) : null}
          </div>

          <div className="list-toolbar-row">
            <NameSearch
              inputRef={props.nameFilterRef}
              applied={props.nameQuery}
              onApply={props.onNameQuery}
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
              {props.mode === "library" ? (
                <button
                  type="button"
                  className="btn primary compact"
                  disabled={props.busy}
                  onClick={props.onCreateBlank}
                >
                  新建
                </button>
              ) : null}
              <button
                type="button"
                className="btn quiet compact"
                disabled={props.busy}
                onClick={props.onCheckAllUpdates}
              >
                检查更新
              </button>
              <RowMoreMenu
                items={maintenanceItems}
                disabled={props.busy}
                label="更多"
              />
            </div>
          </div>

          {todoChips.length > 0 || missingLockCount > 0 || starredCount > 0 || props.starredOnly ? (
            <div className="todo-chip-row" aria-label="待办筛选">
              <div className="todo-chip-filters">
                {starredCount > 0 || props.starredOnly ? (
                  <button
                    type="button"
                    className={
                      props.starredOnly
                        ? "todo-chip tone-signal current"
                        : "todo-chip tone-signal"
                    }
                    title="只看星标"
                    aria-pressed={props.starredOnly}
                    disabled={props.busy}
                    onClick={() => props.onStarredOnly(!props.starredOnly)}
                  >
                    星标 {starredCount}
                  </button>
                ) : null}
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
              {props.mode === "agent" &&
              !props.upgradePromptHidden &&
              props.upgradableNames.length > 0 ? (
                <button
                  type="button"
                  className="todo-action warn"
                  disabled={props.busy}
                  onClick={() => props.onUpgradeNames(props.upgradableNames)}
                >
                  升级全部可升级 {props.upgradableNames.length}
                </button>
              ) : null}
            </div>
          ) : props.mode === "agent" &&
            !props.upgradePromptHidden &&
            props.upgradableNames.length > 0 ? (
            <div className="todo-chip-row">
              <button
                type="button"
                className="todo-action warn"
                disabled={props.busy}
                onClick={() => props.onUpgradeNames(props.upgradableNames)}
              >
                升级全部可升级 {props.upgradableNames.length}
              </button>
            </div>
          ) : null}

          <CliResultBanner
            warnings={props.cliWarnings}
            message={props.cliMessage}
            onDismiss={props.onDismissCliResult}
          />
        </div>
      </div>

      <div className="skills-list-scroll">
        {props.mode === "library" ? (
          (() => {
            const emptyKind = listEmptyKind({
              loading: props.loading,
              itemCount: props.rows.length,
              visibleCount: visibleLibraryRows.length,
              registeredCount: props.registeredCount,
              kind: "skill-library",
            });
            const empty = listEmptyCopy(emptyKind, "skill");
            if (empty) {
              return (
                <div className="empty empty-hero">
                  <p>{empty.title}</p>
                  {empty.sub ? <span className="empty-sub">{empty.sub}</span> : null}
                  {empty.action && props.onEmptyAction ? (
                    <button
                      type="button"
                      className="btn primary"
                      disabled={props.busy}
                      onClick={props.onEmptyAction}
                    >
                      {empty.action}
                    </button>
                  ) : null}
                </div>
              );
            }
            return (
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
              onSetInstallScope={props.onSetInstallScope}
              onMetaRow={props.onMetaRow}
              onDiffRow={props.onDiffRow}
              onToggleStarred={props.onToggleStarred}
              nameQuery={props.nameQuery}
              duplicateMarks={props.duplicateMarks}
              multiInstallMarks={props.multiInstallMarks ?? new Map()}
            />
            );
          })()
        ) : props.loading ? (
          <p className="empty">读取中…</p>
        ) : props.slot ? (
          <AgentSkillList
            key={props.slot.path}
            slot={props.slot}
            groups={props.groups}
            filter={props.statusFilter}
            scopeFilter={props.scopeFilter}
            starredOnly={props.starredOnly}
            selectedSkill={props.selectedSkill}
            checkedSkills={props.checkedSkills}
            onToggleChecked={props.onToggleChecked}
            onToggleAllChecked={props.onToggleAllChecked}
            onOpenSkill={props.onOpenSkill}
            onInstallSkill={props.onInstallSkill}
            onDiffSkill={props.onDiffSkill}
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
            onSetInstallScope={props.onSetInstallScope}
            onToggleStarred={props.onToggleStarred}
            nameQuery={props.nameQuery}
            duplicateMarks={props.duplicateMarks}
            multiInstallMarks={props.multiInstallMarks ?? new Map()}
            onDedupe={props.onDedupe}
            missingLockNames={props.missingLockNames}
            onRepairLockName={(name) => props.onRepairLockNames([name])}
            onUpgradeNames={props.onUpgradeNames}
          />
        ) : (
          <p className="empty">
            {props.emptyHint ?? "在左侧选择 Agent，或先到左下角设置登记"}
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
          selectAll={{
            checked:
              librarySelectableNames.length > 0 &&
              checkedLibraryNames.length === librarySelectableNames.length,
            indeterminate:
              checkedLibraryNames.length > 0 &&
              checkedLibraryNames.length < librarySelectableNames.length,
            onChange: (checked) =>
              props.onToggleAllChecked(librarySelectableNames, checked),
          }}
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
          canDedupe={checkedDuplicateNames.length > 0}
          onDedupe={() => props.onDedupe(checkedDuplicateNames)}
          selectAll={{
            checked:
              checkedCount > 0 &&
              checkedCount ===
                Object.keys(props.checkedSkills).filter(
                  (name) => props.checkedSkills[name] && visibleNameSet.has(name),
                ).length &&
              checkedCount ===
                flatAgentRows.filter((row) =>
                  visibleNameSet.has(skillRowKey(row.skill.name, row.skill.slotPath)),
                ).length,
            indeterminate: checkedCount > 0,
            onChange: (checked) =>
              props.onToggleAllChecked([...visibleNameSet], checked),
          }}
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
  onSetInstallScope,
  onMetaRow,
  onDiffRow,
  onToggleStarred,
  nameQuery,
  duplicateMarks,
  multiInstallMarks,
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
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
  onMetaRow: (row: LibrarySkillRow) => void;
  onDiffRow: (row: LibrarySkillRow) => void;
  onToggleStarred: (name: string, starred: boolean) => void;
  nameQuery: string;
  duplicateMarks: Map<string, string>;
  multiInstallMarks: Map<string, string>;
}) {
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: RowMenuItem[];
  } | null>(null);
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
          const statusChip = sourceStatusChip(row.summarySource);
          const starred = Boolean(row.starred);
          const moreItems: RowMenuItem[] = [
            {
              id: "star",
              label: starred ? "取消星标" : "加星标",
              onSelect: () => onToggleStarred(row.name, !starred),
              disabled: busy,
            },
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
          const primaryLabel = canInstall
            ? "安装"
            : canDiff
              ? "查看差异"
              : row.summarySource === "libraryOnly"
                ? "设置安装目标"
                : null;
          const onPrimary = canInstall
            ? () => onInstallRow(row)
            : canDiff
              ? () => onDiffRow(row)
              : () => onExpectedRow(row);
          const scopeChip = useScopeChip(row);
          const matchReason = nameQueryMatchReason(
            row.name,
            row.description ?? "",
            nameQuery,
          );
          const multiMark = multiInstallMarks.get(row.name);
          const dupMark = duplicateMarks.get(row.name);
          const relationChip = dupMark
            ? { short: "重复", title: dupMark, tone: "warn" }
            : multiMark
              ? { short: "多处", title: multiMark, tone: "neutral" }
              : null;
          return (
            <li
              key={row.name}
              className="skill-flat-row"
              data-row-name={row.name}
              onContextMenu={(event) => {
                event.preventDefault();
                setContextMenu({
                  x: event.clientX,
                  y: event.clientY,
                  items: moreItems,
                });
              }}
            >
              <label className="skill-check">
                <input
                  type="checkbox"
                  checked={checkedSkills[row.name] ?? false}
                  disabled={busy}
                  onChange={(event) =>
                    onToggleChecked(row.name, event.target.checked)
                  }
                />
              </label>
              <button
                type="button"
                className={active ? "skill-row-btn selected" : "skill-row-btn"}
                onClick={() => onOpen(row)}
              >
                <span className="skill-row-main">
                  <span className="skill-title">
                    <span className="skill-name" title={row.name}>{row.name}</span>
                    {starred ? (
                      <StarButton
                        disabled={busy}
                        onToggle={() => onToggleStarred(row.name, false)}
                      />
                    ) : null}
                  </span>
                  <span className={`row-status tone-${statusChip.tone}`}>
                    <span className="status-dot" aria-hidden />
                    {statusChip.label}
                  </span>
                  {relationChip ? (
                    <span
                      className={`light-chip tone-${relationChip.tone}`}
                      title={relationChip.title}
                    >
                      {relationChip.short}
                    </span>
                  ) : null}
                </span>
                {row.description ? (
                  <span className="skill-desc">{row.description}</span>
                ) : null}
              </button>
              {scopeChip || matchReason ? (
                <span className="skill-row-chips">
                  {scopeChip ? (
                    <span className={`light-chip tone-${scopeChip.tone}`} title={scopeChip.title}>
                      {scopeChip.label}
                    </span>
                  ) : null}
                  {matchReason ? <span className="light-chip">{matchReason}</span> : null}
                </span>
              ) : null}
              <div className="row-actions">
                {primaryLabel ? (
                  <button
                    type="button"
                    className="btn secondary compact"
                    disabled={busy}
                    onClick={(event) => {
                      event.stopPropagation();
                      onPrimary();
                    }}
                  >
                    {primaryLabel}
                  </button>
                ) : null}
                <RowMoreMenu items={moreItems} disabled={busy} />
              </div>
            </li>
          );
        })}
      </ul>
      <RowContextMenu
        items={contextMenu?.items ?? []}
        disabled={busy}
        point={contextMenu}
        onClose={() => setContextMenu(null)}
      />
    </>
  );
}

function AgentSkillList({
  slot,
  groups,
  filter,
  scopeFilter,
  starredOnly,
  selectedSkill,
  checkedSkills,
  onToggleChecked,
  onToggleAllChecked,
  onOpenSkill,
  onInstallSkill,
  onDiffSkill,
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
  onSetInstallScope,
  onToggleStarred,
  nameQuery,
  duplicateMarks,
  multiInstallMarks,
  onDedupe,
  missingLockNames,
  onRepairLockName,
  onUpgradeNames,
}: {
  slot: SlotScan;
  groups: SkillGroup[];
  filter: StatusFilter;
  scopeFilter: ScopeFilter;
  starredOnly: boolean;
  selectedSkill: SelectedSkill | null;
  checkedSkills: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onToggleAllChecked: (names: string[], checked: boolean) => void;
  onOpenSkill: (skill: SkillEntry, source: string) => void;
  onInstallSkill: (skill: SkillEntry, source: string) => void;
  onDiffSkill: (skill: SkillEntry, source: string) => void;
  busy: boolean;
  canTransfer: boolean;
  onImportNames: (names: string[]) => void;
  onCopyNames: (names: string[]) => void;
  onMigrateNames: (names: string[]) => void;
  onDeleteNames: (names: string[]) => void;
  onIgnoreNames: (names: string[]) => void;
  onUnignoreNames: (names: string[]) => void;
  onOpenDirectory: (name: string, slotPath?: string) => void;
  machineReady: boolean;
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
  onToggleStarred: (name: string, starred: boolean) => void;
  nameQuery: string;
  duplicateMarks: Map<string, string>;
  multiInstallMarks: Map<string, string>;
  onDedupe: (names: string[]) => void;
  missingLockNames: Set<string>;
  onRepairLockName: (name: string) => void;
  onUpgradeNames: (names: string[]) => void;
}) {
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: RowMenuItem[];
  } | null>(null);
  const rows = flattenGroups(groups).filter(
    (row) =>
      passesFilter(
        row.source,
        row.skill.name,
        filter,
        duplicateMarks,
        Boolean(row.skill.ignored),
        multiInstallMarks,
      ) &&
      passesScope(row.skill, scopeFilter, row.skill.inLibrary) &&
      (!starredOnly || Boolean(row.skill.starred)) &&
      matchesNameQuery(row.skill.name, row.skill.description ?? "", nameQuery),
  );
  const selectableNames = rows
    .filter((row) => row.source !== "notInstalled" && (canTransfer || slot.writable))
    .map((row) => skillRowKey(row.skill.name, row.skill.slotPath));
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
            : "没有匹配的 skill。试试清空搜索或换筛选。"}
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
              const rowKey = skillRowKey(skill.name, skill.slotPath);
              const active =
                selectedSkill?.skill.name === skill.name &&
                (!skill.slotPath ||
                  !selectedSkill.slotPath ||
                  selectedSkill.slotPath === skill.slotPath);
              const canSelect = source !== "notInstalled";
              const showCheck = canSelect && (canTransfer || slot.writable);
              const missingLock = missingLockNames.has(skill.name);
              const statusChip = sourceStatusChip(source);
              const relationChip =
                source === "notInstalled"
                  ? null
                  : duplicateMarks.has(skill.name)
                    ? {
                        short: "重复",
                        title: duplicateMarks.get(skill.name)!,
                        tone: "warn",
                      }
                    : multiInstallMarks.has(skill.name)
                      ? {
                          short: "多处",
                          title: multiInstallMarks.get(skill.name)!,
                          tone: "neutral",
                        }
                      : null;
              const duplicateMark = relationChip?.title;
              const matchReason = nameQueryMatchReason(
                skill.name,
                skill.description ?? "",
                nameQuery,
              );
              const showScopeChip =
                skill.scope === "project" || skill.scope === "temp";
              const statusWord = skill.ignored
                ? "已忽略"
                : missingLock
                  ? "缺锁"
                  : statusChip.label;
              const moreItems: RowMenuItem[] = [];
              const primaryLabel =
                source === "notInstalled" && slot.writable
                  ? "安装"
                  : source === "localOnly" && !skill.ignored
                    ? "保存到技能库"
                    : source === "modified"
                      ? "查看差异"
                      : source === "upgradable"
                        ? "升级"
                        : null;
              const onPrimary = () => {
                if (source === "notInstalled") {
                  onInstallSkill(skill, source);
                  return;
                }
                if (source === "localOnly") {
                  onImportNames([rowKey]);
                  return;
                }
                if (source === "modified") {
                  onDiffSkill(skill, source);
                  return;
                }
                if (source === "upgradable") {
                  onUpgradeNames([skill.name]);
                }
              };
              if (duplicateMark) {
                moreItems.push({
                  id: "dedupe",
                  label: "去重",
                  onSelect: () => onDedupe([skill.name]),
                  disabled: busy,
                });
              }
              if (source !== "notInstalled") {
                moreItems.push({
                  id: "reveal",
                  label: "打开目录",
                  onSelect: () => onOpenDirectory(skill.name, skill.slotPath),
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
              if (source === "localOnly" && !skill.ignored) {
                moreItems.push({
                  id: "import",
                  label: "保存到技能库",
                  onSelect: () => onImportNames([rowKey]),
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
                const starred = Boolean(skill.starred);
                moreItems.push({
                  id: "star",
                  label: starred ? "取消星标" : "加星标",
                  onSelect: () => onToggleStarred(skill.name, !starred),
                  disabled: busy,
                });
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
                    onSelect: () => onMigrateNames([rowKey]),
                    disabled: busy,
                  },
                  {
                    id: "copy",
                    label: "复制",
                    onSelect: () => onCopyNames([rowKey]),
                    disabled: busy,
                  },
                );
              }
              if (slot.writable && canSelect) {
                moreItems.push({
                  id: "delete",
                  label: "删除",
                  onSelect: () => onDeleteNames([rowKey]),
                  disabled: busy,
                  danger: true,
                });
              }
              return (
                <li
                  key={`${source}-${skill.name}-${skill.slotPath ?? ""}`}
                  className="skill-flat-row"
                  data-row-name={rowKey}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setContextMenu({
                      x: event.clientX,
                      y: event.clientY,
                      items: moreItems,
                    });
                  }}
                >
                  {showCheck ? (
                    <label className="skill-check">
                      <input
                        type="checkbox"
                        checked={checkedSkills[rowKey] ?? false}
                        disabled={busy}
                        onChange={(event) =>
                          onToggleChecked(rowKey, event.target.checked)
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
                      <span className="skill-title">
                        <span className="skill-name" title={skill.name}>{skill.name}</span>
                        {skill.inLibrary && skill.starred ? (
                          <StarButton
                            disabled={busy}
                            onToggle={() => onToggleStarred(skill.name, false)}
                          />
                        ) : null}
                      </span>
                      <span className={`row-status tone-${statusChip.tone}`}>
                        <span className="status-dot" aria-hidden />
                        {statusWord}
                      </span>
                      {source === "localOnly" ? (
                        <span className="light-chip tone-local">只在本机</span>
                      ) : null}
                      {relationChip ? (
                        <span
                          className={`light-chip tone-${relationChip.tone}`}
                          title={relationChip.title}
                        >
                          {relationChip.short}
                        </span>
                      ) : null}
                    </span>
                    {skill.description ? (
                      <span className="skill-desc">{skill.description}</span>
                    ) : null}
                  </button>
                  {showScopeChip || matchReason ? (
                    <span className="skill-row-chips">
                      {showScopeChip ? (
                        <span className="light-chip">
                          {skill.scope === "project" ? "项目" : "临时"}
                        </span>
                      ) : null}
                      {matchReason ? (
                        <span className="light-chip">{matchReason}</span>
                      ) : null}
                    </span>
                  ) : null}
                  <div className="row-actions">
                    {primaryLabel ? (
                      <button
                        type="button"
                        className="btn secondary compact"
                        disabled={busy}
                        onClick={(event) => {
                          event.stopPropagation();
                          onPrimary();
                        }}
                      >
                        {primaryLabel}
                      </button>
                    ) : null}
                    <RowMoreMenu items={moreItems} disabled={busy} />
                  </div>
                </li>
              );
            })}
          </ul>
          <RowContextMenu
            items={contextMenu?.items ?? []}
            disabled={busy}
            point={contextMenu}
            onClose={() => setContextMenu(null)}
          />
        </>
      )}
    </>
  );
}

function StarButton({
  disabled,
  onToggle,
}: {
  starred?: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <span
      role="button"
      className="skill-star-btn"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      aria-label="取消星标"
      title="取消星标"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!disabled) onToggle();
      }}
      onKeyDown={(event) => {
        if (disabled) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          onToggle();
        }
      }}
    >
      <svg className="skill-star-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 4.2l2.2 5.2 5.6.5-4.25 3.75 1.25 5.45L12 16.2l-4.8 2.9 1.25-5.45-4.25-3.75 5.6-.5z"
          fill="currentColor"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
    </span>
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

