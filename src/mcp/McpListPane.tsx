import { useMemo, type RefObject } from "react";
import { MachineScopeMark } from "../ui/InstallScopeField";
import NameSearch from "../ui/NameSearch";
import { matchesNameQuery } from "../ui/nameQuery";
import RowMoreMenu, { type RowMenuItem } from "../ui/RowMoreMenu";
import {
  expectedScopeChip,
  primaryActionLabel,
  sourceLabel,
  sourceStatusChip,
  sourceTone,
} from "./labels";
import McpBatchBar from "./McpBatchBar";
import type {
  McpClientScan,
  McpEntry,
  McpGroup,
  McpLibraryRow,
  McpStatusFilter,
  SelectedMcp,
} from "./types";

type LibraryProps = {
  mode: "library";
  rows: McpLibraryRow[];
  clients: McpClientScan[];
  selectedName: string | null;
  onOpen: (row: McpLibraryRow) => void;
  busy: boolean;
  checked: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onToggleAllChecked: (names: string[], checked: boolean) => void;
  onInstallRow: (row: McpLibraryRow) => void;
  onDeleteNames: (names: string[]) => void;
  onExpectedRow: (row: McpLibraryRow) => void;
  onDiffRow: (row: McpLibraryRow) => void;
};

type ClientProps = {
  mode: "client";
  client: McpClientScan | null;
  groups: McpGroup[];
  selected: SelectedMcp | null;
  checked: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onOpenEntry: (entry: McpEntry, source: string) => void;
  busy: boolean;
  canTransfer: boolean;
  canImport: boolean;
  onToggleAllChecked: (names: string[], checked: boolean) => void;
  onImport: () => void;
  onImportNames: (names: string[]) => void;
  onCopyNames: (names: string[]) => void;
  onMigrateNames: (names: string[]) => void;
  onDeleteNames: (names: string[]) => void;
  onIgnoreNames: (names: string[]) => void;
  onUnignoreNames: (names: string[]) => void;
  canOverwrite: boolean;
  canAdopt: boolean;
  onOverwrite: () => void;
  onAdopt: () => void;
};

type SharedProps = {
  nameQuery: string;
  onNameQuery: (query: string) => void;
  nameFilterRef: RefObject<HTMLInputElement | null>;
  statusFilter: McpStatusFilter;
  onStatusFilter: (filter: McpStatusFilter) => void;
  onResetFilters: () => void;
  machineReady: boolean;
  machineName: string;
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
};

type Props = SharedProps & (LibraryProps | ClientProps);

function passesFilter(
  source: string,
  filter: McpStatusFilter,
  secretsMissing = false,
  ignored = false,
): boolean {
  if (filter === "ignored") {
    return ignored;
  }
  if (filter === "all") {
    return true;
  }
  if (filter === "secretsMissing") {
    return secretsMissing;
  }
  if (filter === "localOnly") {
    return source === "localOnly" && !ignored;
  }
  return source === filter;
}

function SecretMissingChip() {
  return (
    <span
      className="status-chip tone-warn"
      title="定义已经在库里，这台电脑的凭据里还没有对应密钥。密钥不会随库同步。"
    >
      缺密钥
    </span>
  );
}

function flattenGroups(groups: McpGroup[]): { entry: McpEntry; source: string }[] {
  const rows: { entry: McpEntry; source: string }[] = [];
  for (const group of groups) {
    for (const entry of group.servers) {
      rows.push({ entry, source: group.source });
    }
  }
  rows.sort((a, b) => a.entry.name.localeCompare(b.entry.name));
  return rows;
}

type TodoChip = {
  id: McpStatusFilter;
  label: string;
  count: number;
  tone: string;
};

export default function McpListPane(props: Props) {
  const flatClientRows =
    props.mode === "client" ? flattenGroups(props.groups) : [];

  const visibleLibraryRows =
    props.mode === "library"
      ? props.rows
          .filter(
            (row) =>
              passesFilter(row.summarySource, props.statusFilter, row.secretsMissing) &&
              matchesNameQuery(row.name, "", props.nameQuery),
          )
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name))
      : [];
  const visibleNameSet =
    props.mode === "client"
      ? new Set(
          flatClientRows
            .filter(
              (row) =>
                passesFilter(
                  row.source,
                  props.statusFilter,
                  row.entry.secretsMissing,
                  Boolean(row.entry.ignored),
                ) && matchesNameQuery(row.entry.name, "", props.nameQuery),
            )
            .map((row) => row.entry.name),
        )
      : new Set(visibleLibraryRows.map((row) => row.name));
  const checkedNames = Object.entries(props.checked)
    .filter(([name, on]) => on && visibleNameSet.has(name))
    .map(([name]) => name);
  const checkedCount = checkedNames.length;

  const todoChips = useMemo(() => {
    const namedLibraryRows =
      props.mode === "library"
        ? props.rows.filter((row) => matchesNameQuery(row.name, "", props.nameQuery))
        : [];
    const namedClientRows =
      props.mode === "client"
        ? flatClientRows.filter((row) =>
            matchesNameQuery(row.entry.name, "", props.nameQuery),
          )
        : [];
    const sources =
      props.mode === "library"
        ? namedLibraryRows.map((row) => row.summarySource)
        : namedClientRows
            .filter((row) => !(row.source === "localOnly" && row.entry.ignored))
            .map((row) => row.source);
    const ignoredCount =
      props.mode === "client"
        ? namedClientRows.filter((row) => row.entry.ignored).length
        : 0;
    const counts: Record<string, number> = {};
    for (const source of sources) {
      counts[source] = (counts[source] ?? 0) + 1;
    }
    const chips: TodoChip[] = [];
    const push = (id: McpStatusFilter, label: string, tone: string) => {
      const count = counts[id] ?? 0;
      if (count > 0) {
        chips.push({ id, label, count, tone });
      }
    };
    push("notInstalled", "未安装", "miss");
    push("modified", "有改动", "warn");
    push("localOnly", "未入库", "local");
    if (ignoredCount > 0) {
      chips.push({ id: "ignored", label: "已忽略", count: ignoredCount, tone: "neutral" });
    }
    const missingSecrets =
      props.mode === "library"
        ? namedLibraryRows.filter((row) => row.secretsMissing).length
        : namedClientRows.filter((row) => row.entry.secretsMissing).length;
    if (missingSecrets > 0) {
      chips.push({
        id: "secretsMissing",
        label: "缺密钥",
        count: missingSecrets,
        tone: "warn",
      });
    }
    return chips.filter(
      (chip) => chip.count > 0 || chip.id === props.statusFilter,
    );
  }, [flatClientRows, props]);

  return (
    <section className="skills-list-pane">
      <div className="skills-command">
        <div className="list-toolbar-main">
          <div className="list-context">
            <h2 className="list-context-title">
              {props.mode === "client" && props.client
                ? props.client.displayName
                : "MCP 库"}
            </h2>
            {props.mode === "client" && props.client ? (
              <div className="list-context-path" title={props.client.configPath}>
                {props.client.format === "toml" ? "TOML" : "JSON"} ·{" "}
                {props.client.configPath}
                {props.client.writable ? "" : " · 只读"}
              </div>
            ) : (
              <div className="list-context-path">
                库里的 MCP，再安装到各个客户端
              </div>
            )}
          </div>
          <div className="list-toolbar-row">
            <NameSearch
              inputRef={props.nameFilterRef}
              applied={props.nameQuery}
              onApply={props.onNameQuery}
              onReset={props.onResetFilters}
              placeholder="搜索 server 名"
              label="搜索 server 名"
            />
          </div>
          {todoChips.length > 0 ? (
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
                        props.onStatusFilter(active ? "all" : chip.id)
                      }
                    >
                      {chip.label} {chip.count}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          {props.mode === "library" && props.clients.length > 0 ? (
            <div className="matrix-legend" aria-label="各客户端状态图例">
              <span className="matrix-legend-label">各客户端</span>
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
              库里还没有 MCP。
              <span className="empty-sub">
                先在设置登记客户端，再从客户端「收入库」。
              </span>
            </p>
          ) : visibleLibraryRows.length === 0 ? (
            <p className="empty">没有匹配的 MCP。试试重置或换筛选。</p>
          ) : (
            <LibraryMcpList
              rows={visibleLibraryRows}
              clients={props.clients}
              selectedName={props.selectedName}
              onOpen={props.onOpen}
              busy={props.busy}
              checked={props.checked}
              onToggleChecked={props.onToggleChecked}
              onToggleAllChecked={props.onToggleAllChecked}
              onInstallRow={props.onInstallRow}
              onDeleteNames={props.onDeleteNames}
              onExpectedRow={props.onExpectedRow}
              machineReady={props.machineReady}
              machineName={props.machineName}
              onSetInstallScope={props.onSetInstallScope}
              onDiffRow={props.onDiffRow}
            />
          )
        ) : !props.client ? (
          <p className="empty">在左侧选择客户端，或先到顶栏设置登记</p>
        ) : (
          <ClientServerList
            key={props.client.id}
            client={props.client}
            groups={props.groups}
            filter={props.statusFilter}
            selected={props.selected}
            checked={props.checked}
            onToggleChecked={props.onToggleChecked}
            onOpenEntry={props.onOpenEntry}
            busy={props.busy}
            canTransfer={props.canTransfer}
            onToggleAllChecked={props.onToggleAllChecked}
            onImportNames={props.onImportNames}
            onCopyNames={props.onCopyNames}
            onMigrateNames={props.onMigrateNames}
            onDeleteNames={props.onDeleteNames}
            onIgnoreNames={props.onIgnoreNames}
            onUnignoreNames={props.onUnignoreNames}
            machineReady={props.machineReady}
            machineName={props.machineName}
            onSetInstallScope={props.onSetInstallScope}
            nameQuery={props.nameQuery}
          />
        )}
      </div>

      {props.mode === "library" ? (
        <McpBatchBar
          checkedCount={checkedCount}
          busy={props.busy}
          canDeleteLibrary={checkedCount > 0}
          onDeleteLibrary={() => props.onDeleteNames(checkedNames)}
        />
      ) : (
        <McpBatchBar
          checkedCount={checkedCount}
          busy={props.busy}
          writable={props.client?.writable ?? false}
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
        />
      )}
    </section>
  );
}

function LibraryMcpList({
  rows,
  clients,
  selectedName,
  onOpen,
  busy,
  checked,
  onToggleChecked,
  onToggleAllChecked,
  onInstallRow,
  onDeleteNames,
  onExpectedRow,
  machineReady,
  machineName,
  onSetInstallScope,
  onDiffRow,
}: {
  rows: McpLibraryRow[];
  clients: McpClientScan[];
  selectedName: string | null;
  onOpen: (row: McpLibraryRow) => void;
  busy: boolean;
  checked: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onToggleAllChecked: (names: string[], checked: boolean) => void;
  onInstallRow: (row: McpLibraryRow) => void;
  onDeleteNames: (names: string[]) => void;
  onExpectedRow: (row: McpLibraryRow) => void;
  machineReady: boolean;
  machineName: string;
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
  onDiffRow: (row: McpLibraryRow) => void;
}) {
  const selectableNames = rows.map((row) => row.name);
  const checkedSelectable = selectableNames.filter((name) => checked[name]);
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
          const selected = selectedName === row.name;
          const canInstall = clients.some(
            (client) =>
              row.clientStatuses[client.id] === "notInstalled" && client.writable,
          );
          const canDiff = clients.some(
            (client) => row.clientStatuses[client.id] === "modified",
          );
          const scope = expectedScopeChip(
            row.expectedAgents,
            (id) => clients.find((client) => client.id === id)?.displayName ?? id,
          );
          const statusChip = sourceStatusChip(row.summarySource);
          const primary = canInstall ? "安装" : canDiff ? "差异" : null;
          const moreItems: RowMenuItem[] = [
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
                  checked={Boolean(checked[row.name])}
                  onChange={(event) =>
                    onToggleChecked(row.name, event.target.checked)
                  }
                />
              </label>
              <button
                type="button"
                className={selected ? "skill-row-btn selected" : "skill-row-btn"}
                title={scope?.title || undefined}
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
                  {row.secretsMissing ? <SecretMissingChip /> : null}
                  <MachineScopeMark
                    machines={row.expectedMachines}
                    machineName={machineName}
                  />
                </span>
                <span className="status-matrix" aria-label="各客户端状态">
                  {clients.map((client) => {
                    const source = row.clientStatuses[client.id];
                    if (!source) {
                      return (
                        <span
                          key={client.id}
                          className="matrix-dot tone-neutral"
                          title={`${client.displayName}：未出现`}
                        />
                      );
                    }
                    return (
                      <span
                        key={client.id}
                        className={`matrix-dot tone-${sourceTone(source)}`}
                        title={`${client.displayName}：${sourceLabel(source)}`}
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

function ClientServerList({
  client,
  groups,
  filter,
  selected,
  checked,
  onToggleChecked,
  onOpenEntry,
  busy,
  canTransfer,
  onToggleAllChecked,
  onImportNames,
  onCopyNames,
  onMigrateNames,
  onDeleteNames,
  onIgnoreNames,
  onUnignoreNames,
  machineReady,
  machineName,
  onSetInstallScope,
  nameQuery,
}: {
  client: McpClientScan;
  groups: McpGroup[];
  filter: McpStatusFilter;
  selected: SelectedMcp | null;
  checked: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onOpenEntry: (entry: McpEntry, source: string) => void;
  busy: boolean;
  canTransfer: boolean;
  onToggleAllChecked: (names: string[], checked: boolean) => void;
  onImportNames: (names: string[]) => void;
  onCopyNames: (names: string[]) => void;
  onMigrateNames: (names: string[]) => void;
  onDeleteNames: (names: string[]) => void;
  onIgnoreNames: (names: string[]) => void;
  onUnignoreNames: (names: string[]) => void;
  machineReady: boolean;
  machineName: string;
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
  nameQuery: string;
}) {
  const rows = flattenGroups(groups).filter(
    (row) =>
      passesFilter(row.source, filter, row.entry.secretsMissing, Boolean(row.entry.ignored)) &&
      matchesNameQuery(row.entry.name, "", nameQuery),
  );
  const selectableNames = rows
    .filter((row) => row.source !== "notInstalled" && (canTransfer || client.writable))
    .map((row) => row.entry.name);
  const checkedSelectable = selectableNames.filter((name) => checked[name]);
  const allChecked =
    selectableNames.length > 0 && checkedSelectable.length === selectableNames.length;
  const someChecked =
    checkedSelectable.length > 0 && checkedSelectable.length < selectableNames.length;

  if (rows.length === 0) {
    return (
      <p className="empty">
        {groups.every((g) => g.servers.length === 0)
          ? "这个客户端还没有 MCP。"
          : "没有匹配的 MCP。试试重置或换筛选。"}
      </p>
    );
  }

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
      {rows.map(({ entry, source }) => {
        const isSelected =
          selected?.entry.name === entry.name && selected.source === source;
        const canSelect = source !== "notInstalled";
        const showCheck = canSelect && (canTransfer || client.writable);
        const statusChip = sourceStatusChip(source);
        const primary = primaryActionLabel(source);
        const moreItems: RowMenuItem[] = [];
        if (canTransfer) {
          moreItems.push(
            {
              id: "migrate",
              label: "迁移",
              onSelect: () => onMigrateNames([entry.name]),
              disabled: busy,
            },
            {
              id: "copy",
              label: "复制",
              onSelect: () => onCopyNames([entry.name]),
              disabled: busy,
            },
          );
        }
        if (source === "localOnly" && !entry.ignored) {
          moreItems.push({
            id: "ignore",
            label: "忽略",
            onSelect: () => onIgnoreNames([entry.name]),
            disabled: busy,
          });
        }
        if (entry.inLibrary) {
          moreItems.push(
            ...scopeMenuItems(entry.expectedMachines, machineReady, busy, (scope) =>
              onSetInstallScope(entry.name, entry.expectedAgents, scope),
            ),
          );
        }
        if (entry.ignored) {
          moreItems.push({
            id: "unignore",
            label: "取消忽略",
            onSelect: () => onUnignoreNames([entry.name]),
            disabled: busy,
          });
        }
        if (client.writable && canSelect) {
          moreItems.push({
            id: "delete",
            label: "删除",
            onSelect: () => onDeleteNames([entry.name]),
            disabled: busy,
            danger: true,
          });
        }
        return (
          <li key={`${source}-${entry.name}`} className="skill-flat-row">
            {showCheck ? (
              <label className="skill-check">
                <input
                  type="checkbox"
                  checked={Boolean(checked[entry.name])}
                  onChange={(event) =>
                    onToggleChecked(entry.name, event.target.checked)
                  }
                />
              </label>
            ) : (
              <span className="skill-check-spacer" />
            )}
            <button
              type="button"
              className={isSelected ? "skill-row-btn selected" : "skill-row-btn"}
              onClick={() => onOpenEntry(entry, source)}
            >
              <span className="skill-row-main">
                <span className="skill-name">{entry.name}</span>
                {statusChip ? (
                  <span className={`status-chip tone-${statusChip.tone}`}>
                    <span className="status-dot" aria-hidden />
                    {statusChip.label}
                  </span>
                ) : null}
                {entry.ignored ? (
                  <span className="row-mark" title="已忽略，不计入未入库">
                    已忽略
                  </span>
                ) : null}
                {entry.inLibrary ? (
                  <MachineScopeMark
                    machines={entry.expectedMachines}
                    machineName={machineName}
                  />
                ) : null}
                {entry.secretsMissing ? <SecretMissingChip /> : null}
              </span>
            </button>
            <div className="row-actions">
              {primary === "收入库" && !entry.ignored ? (
                <button
                  type="button"
                  className="btn secondary compact"
                  disabled={busy}
                  onClick={() => onImportNames([entry.name])}
                >
                  收入库
                </button>
              ) : null}
              {entry.ignored ? (
                <button
                  type="button"
                  className="btn secondary compact"
                  disabled={busy}
                  onClick={() => onUnignoreNames([entry.name])}
                >
                  取消忽略
                </button>
              ) : null}
              {primary === "差异" ? (
                <button
                  type="button"
                  className="btn secondary compact"
                  disabled={busy}
                  onClick={() => onOpenEntry(entry, source)}
                >
                  差异
                </button>
              ) : null}
              {primary === "安装" && client.writable ? (
                <button
                  type="button"
                  className="btn secondary compact"
                  disabled={busy}
                  onClick={() => onOpenEntry(entry, source)}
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
