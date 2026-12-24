import { useMemo, useState, type RefObject } from "react";
import NameSearch from "../ui/NameSearch";
import PathReveal from "../ui/PathReveal";
import { matchesNameQuery } from "../ui/nameQuery";
import { listEmptyCopy, listEmptyKind } from "../ui/listEmpty";
import RowMoreMenu, {
  RowContextMenu,
  type RowMenuItem,
} from "../ui/RowMoreMenu";
import { sourceStatusChip } from "./labels";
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
  onInstallNames: (names: string[]) => void;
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
  onInstallEntry?: (entry: McpEntry) => void;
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
  machineReady: boolean;
  onToggleSidebar?: () => void;
  machineName: string;
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
  loading: boolean;
  registeredCount: number;
  onEmptyAction?: () => void;
  onOpenLibrary?: () => void;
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
  const libraryInstallableNames =
    props.mode === "library"
      ? visibleLibraryRows
          .filter((row) =>
            props.clients.some(
              (client) =>
                row.clientStatuses[client.id] === "notInstalled" && client.writable,
            ),
          )
          .map((row) => row.name)
      : [];
  const checkedLibraryInstallable = checkedNames.filter((name) =>
    libraryInstallableNames.includes(name),
  );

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
            {props.onToggleSidebar ? (
              <button
                type="button"
                className="btn ghost compact sidebar-toggle"
                onClick={props.onToggleSidebar}
              >
                空间
              </button>
            ) : null}
            <h2 className="list-context-title">
              {props.mode === "client" && props.client
                ? props.client.displayName
                : "MCP 库"}
            </h2>
            {props.mode === "client" && props.client ? (
              <PathReveal
                path={props.client.configPath}
                suffix={`${props.client.format === "toml" ? " · TOML" : " · JSON"}${
                  props.client.writable ? "" : " · 只读"
                }`}
              />
            ) : null}
          </div>
          <div className="list-toolbar-row">
            <NameSearch
              inputRef={props.nameFilterRef}
              applied={props.nameQuery}
              onApply={props.onNameQuery}
              placeholder="搜索 server 名"
              label="搜索 server 名"
            />
            {props.mode === "library" && props.onOpenLibrary ? (
              <button
                type="button"
                className="btn quiet compact"
                disabled={props.busy}
                onClick={props.onOpenLibrary}
              >
                打开库目录
              </button>
            ) : null}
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
              kind: "mcp-library",
            });
            const empty = listEmptyCopy(emptyKind, "mcp");
            if (empty) {
              return (
                <div className="empty empty-hero">
                  <p>{empty.title}</p>
                  {empty.sub ? <span className="empty-sub">{empty.sub}</span> : null}
                  {empty.action && props.onEmptyAction ? (
                    <button
                      type="button"
                      className="btn primary"
                      onClick={props.onEmptyAction}
                    >
                      {empty.action}
                    </button>
                  ) : null}
                </div>
              );
            }
            return (
              <>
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
              onSetInstallScope={props.onSetInstallScope}
              onDiffRow={props.onDiffRow}
            />
              </>
            );
          })()
        ) : props.loading ? (
          <p className="empty">读取中…</p>
        ) : !props.client ? (
          <p className="empty">在左侧选择客户端，或先到左下角设置登记</p>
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
            onInstallEntry={props.onInstallEntry}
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
            onSetInstallScope={props.onSetInstallScope}
            nameQuery={props.nameQuery}
          />
        )}
      </div>

      {props.mode === "library" ? (
        <McpBatchBar
          checkedCount={checkedCount}
          busy={props.busy}
          canInstall={checkedLibraryInstallable.length > 0}
          onInstall={() => props.onInstallNames(checkedLibraryInstallable)}
          canDeleteLibrary={checkedCount > 0}
          onDeleteLibrary={() => props.onDeleteNames(checkedNames)}
          selectAll={{
            checked:
              visibleLibraryRows.length > 0 &&
              checkedCount === visibleLibraryRows.length,
            indeterminate:
              checkedCount > 0 && checkedCount < visibleLibraryRows.length,
            onChange: (on) =>
              props.onToggleAllChecked(
                visibleLibraryRows.map((row) => row.name),
                on,
              ),
          }}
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
          selectAll={{
            checked:
              visibleNameSet.size > 0 && checkedCount === visibleNameSet.size,
            indeterminate: checkedCount > 0 && checkedCount < visibleNameSet.size,
            onChange: (on) => props.onToggleAllChecked([...visibleNameSet], on),
          }}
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
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
  onDiffRow: (row: McpLibraryRow) => void;
}) {
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: RowMenuItem[];
  } | null>(null);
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
          const statusChip = sourceStatusChip(row.summarySource);
          const statusWord = row.secretsMissing ? "缺密钥" : statusChip.label;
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
          if (canInstall) {
            moreItems.unshift({
              id: "install",
              label: "安装",
              onSelect: () => onInstallRow(row),
              disabled: busy,
            });
          }
          if (canDiff) {
            moreItems.unshift({
              id: "diff",
              label: "差异",
              onSelect: () => onDiffRow(row),
              disabled: busy,
            });
          }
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
                  checked={Boolean(checked[row.name])}
                  disabled={busy}
                  onChange={(event) =>
                    onToggleChecked(row.name, event.target.checked)
                  }
                />
              </label>
              <button
                type="button"
                className={selected ? "skill-row-btn selected" : "skill-row-btn"}
                onClick={() => onOpen(row)}
              >
                <span className="skill-row-main">
                  <span className="skill-name">{row.name}</span>
                  <span className={`row-status tone-${statusChip.tone}`}>
                    <span className="status-dot" aria-hidden />
                    {statusWord}
                  </span>
                </span>
              </button>
              <div className="row-actions">
                {canInstall ? (
                  <button
                    type="button"
                    className="btn secondary compact"
                    disabled={busy || Boolean(row.secretsMissing)}
                    title={row.secretsMissing ? "先填写本机密钥才能安装" : undefined}
                    onClick={(event) => {
                      event.stopPropagation();
                      onInstallRow(row);
                    }}
                  >
                    安装
                  </button>
                ) : canDiff ? (
                  <button
                    type="button"
                    className="btn secondary compact"
                    disabled={busy}
                    onClick={(event) => {
                      event.stopPropagation();
                      onDiffRow(row);
                    }}
                  >
                    查看差异
                  </button>
                ) : row.summarySource === "libraryOnly" ? (
                  <button
                    type="button"
                    className="btn secondary compact"
                    disabled={busy}
                    onClick={(event) => {
                      event.stopPropagation();
                      onExpectedRow(row);
                    }}
                  >
                    设置安装目标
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

function ClientServerList({
  client,
  groups,
  filter,
  selected,
  checked,
  onToggleChecked,
  onOpenEntry,
  onInstallEntry,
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
  onInstallEntry?: (entry: McpEntry) => void;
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
  onSetInstallScope: (name: string, agentIds: string[], scope: "all" | "machine") => void;
  nameQuery: string;
}) {
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: RowMenuItem[];
  } | null>(null);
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
          : "没有匹配的 MCP。试试清空搜索或换筛选。"}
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
        const statusWord = entry.ignored
          ? "已忽略"
          : entry.secretsMissing
            ? "缺密钥"
            : statusChip.label;
        const moreItems: RowMenuItem[] = [];
        const primaryLabel =
          source === "notInstalled" && client.writable
            ? "安装"
            : source === "localOnly" && !entry.ignored
              ? "保存到 MCP 库"
              : source === "modified"
                ? "查看差异"
                : null;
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
          <li
            key={`${source}-${entry.name}`}
            className="skill-flat-row"
            data-row-name={entry.name}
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
                  checked={Boolean(checked[entry.name])}
                  disabled={busy}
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
                <span className={`row-status tone-${statusChip.tone}`}>
                  <span className="status-dot" aria-hidden />
                  {statusWord}
                </span>
              </span>
            </button>
            <div className="row-actions">
              {primaryLabel ? (
                <button
                  type="button"
                  className="btn secondary compact"
                  disabled={
                    busy || (source === "notInstalled" && Boolean(entry.secretsMissing))
                  }
                  title={
                    source === "notInstalled" && entry.secretsMissing
                      ? "先填写本机密钥才能安装"
                      : undefined
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    if (source === "notInstalled") {
                      if (onInstallEntry) {
                        onInstallEntry(entry);
                        return;
                      }
                      onOpenEntry(entry, source);
                      return;
                    }
                    if (source === "modified") {
                      onOpenEntry(entry, source);
                      return;
                    }
                    onImportNames([entry.name]);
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
