import { useState, type RefObject } from "react";
import {
  expectedScopeChip,
  MCP_STATUS_FILTER_OPTIONS,
  sourceLabel,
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
  onInstallRow: (row: McpLibraryRow) => void;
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
  onImport: () => void;
  onImportNames: (names: string[]) => void;
  onCopyNames: (names: string[]) => void;
  onMigrateNames: (names: string[]) => void;
  onDeleteNames: (names: string[]) => void;
};

type SharedProps = {
  nameQuery: string;
  onNameQuery: (query: string) => void;
  nameFilterRef: RefObject<HTMLInputElement | null>;
  statusFilter: McpStatusFilter;
  onStatusFilter: (filter: McpStatusFilter) => void;
};

type Props = SharedProps & (LibraryProps | ClientProps);

function passesFilter(source: string, filter: McpStatusFilter): boolean {
  if (filter === "all") {
    return true;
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

export default function McpListPane(props: Props) {
  const visibleNameSet =
    props.mode === "client"
      ? new Set(
          flattenGroups(props.groups)
            .filter((row) => passesFilter(row.source, props.statusFilter))
            .map((row) => row.entry.name),
        )
      : new Set<string>();
  const checkedNames =
    props.mode === "client"
      ? Object.entries(props.checked)
          .filter(([name, on]) => on && visibleNameSet.has(name))
          .map(([name]) => name)
      : [];
  const checkedCount = checkedNames.length;

  const notInstalledCount =
    props.mode === "library"
      ? props.rows.filter((row) => row.summarySource === "notInstalled").length
      : props.mode === "client"
        ? flattenGroups(props.groups).filter((row) => row.source === "notInstalled").length
        : 0;

  return (
    <section className="skills-list-pane">
      <div className="skills-command">
        <div className="list-toolbar-main">
          {props.mode === "client" && props.client ? (
            <div className="slot-path" title={props.client.configPath}>
              {props.client.format === "toml" ? "TOML" : "JSON"} · {props.client.configPath}
              {props.client.writable ? "" : " · 只读"}
            </div>
          ) : (
            <div className="slot-path">MCP 库</div>
          )}
          <div className="list-toolbar-controls">
            <input
              ref={props.nameFilterRef}
              className="name-filter-inline"
              value={props.nameQuery}
              onChange={(event) => props.onNameQuery(event.target.value)}
              placeholder="搜索 server 名"
              aria-label="搜索 server 名"
            />
            <select
              className="status-select"
              value={props.statusFilter}
              onChange={(event) =>
                props.onStatusFilter(event.target.value as McpStatusFilter)
              }
              aria-label="状态筛选"
            >
              {MCP_STATUS_FILTER_OPTIONS.map((item) => (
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

      <div className="skills-list-scroll">
        {props.mode === "library" ? (
          props.rows.length === 0 ? (
            <p className="empty">
              库里还没有 MCP 正文。先在设置登记客户端，再从客户端「收入库」。
            </p>
          ) : (
            <ul className="skill-flat-list">
              {props.rows
                .filter((row) => passesFilter(row.summarySource, props.statusFilter))
                .slice()
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((row) => {
                  const selected = props.selectedName === row.name;
                  const canInstall = props.clients.some(
                    (client) =>
                      row.clientStatuses[client.id] === "notInstalled" && client.writable,
                  );
                  const canDiff = props.clients.some(
                    (client) => row.clientStatuses[client.id] === "modified",
                  );
                  const scope = expectedScopeChip(
                    row.expectedAgents,
                    (id) =>
                      props.clients.find((client) => client.id === id)?.displayName ?? id,
                  );
                  return (
                    <li key={row.name} className="skill-flat-row">
                      <button
                        type="button"
                        className={selected ? "skill-row-btn selected" : "skill-row-btn"}
                        onClick={() => props.onOpen(row)}
                      >
                        <span className="skill-row-main">
                          <span className="skill-name">{row.name}</span>
                          <span
                            className={`status-chip tone-${scope.tone}`}
                            title={scope.title}
                          >
                            {scope.label}
                          </span>
                          <span
                            className={`status-chip tone-${sourceTone(row.summarySource)}`}
                          >
                            <span className="status-dot" aria-hidden />
                            {sourceLabel(row.summarySource)}
                          </span>
                        </span>
                        <span className="status-matrix" aria-label="各客户端状态">
                          {props.clients.map((client) => {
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
                        {canInstall ? (
                          <button
                            type="button"
                            className="btn ghost compact"
                            disabled={props.busy}
                            onClick={() => props.onInstallRow(row)}
                          >
                            安装
                          </button>
                        ) : null}
                        {canDiff ? (
                          <button
                            type="button"
                            className="btn ghost compact"
                            disabled={props.busy}
                            onClick={() => props.onDiffRow(row)}
                          >
                            差异
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="btn ghost compact"
                          disabled={props.busy}
                          onClick={() => props.onExpectedRow(row)}
                        >
                          期望安装
                        </button>
                      </div>
                    </li>
                  );
                })}
            </ul>
          )
        ) : !props.client ? (
          <p className="empty">在左侧选择客户端，或先到顶栏「设置」登记</p>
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
            onImportNames={props.onImportNames}
            onCopyNames={props.onCopyNames}
            onMigrateNames={props.onMigrateNames}
            onDeleteNames={props.onDeleteNames}
          />
        )}
      </div>

      {props.mode === "client" ? (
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
        />
      ) : null}
    </section>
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
  onImportNames,
  onCopyNames,
  onMigrateNames,
  onDeleteNames,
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
  onImportNames: (names: string[]) => void;
  onCopyNames: (names: string[]) => void;
  onMigrateNames: (names: string[]) => void;
  onDeleteNames: (names: string[]) => void;
}) {
  const [folded, setFolded] = useState<Record<string, boolean>>(() => {
    const next: Record<string, boolean> = {};
    for (const group of groups) {
      next[group.source] = group.foldedByDefault;
    }
    return next;
  });

  const visibleGroups = groups
    .map((group) => ({
      group,
      servers: passesFilter(group.source, filter)
        ? group.servers.slice().sort((a, b) => a.name.localeCompare(b.name))
        : [],
    }))
    .filter((item) => item.servers.length > 0);

  const totalVisible = visibleGroups.reduce((sum, item) => sum + item.servers.length, 0);

  if (totalVisible === 0) {
    return (
      <p className="empty">
        {groups.every((g) => g.servers.length === 0)
          ? "这个客户端还没有 MCP。"
          : "没有匹配的 MCP。试试清空搜索或换筛选。"}
      </p>
    );
  }

  return (
    <div className="skill-groups">
      {visibleGroups.map(({ group, servers }) => {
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
              <span className="group-count">{servers.length}</span>
              <span className="group-chevron" aria-hidden>
                {isFolded ? "▸" : "▾"}
              </span>
            </button>
            {isFolded ? null : (
              <ul className="skill-flat-list">
                {servers.map((entry) => {
                  const source = group.source;
                  const isSelected =
                    selected?.entry.name === entry.name && selected.source === source;
                  const canSelect = source !== "notInstalled";
                  const showCheck = canSelect && (canTransfer || client.writable);
                  const showActions = canSelect;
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
                          <span className={`status-chip tone-${sourceTone(source)}`}>
                            <span className="status-dot" aria-hidden />
                            {sourceLabel(source)}
                          </span>
                        </span>
                      </button>
                      {showActions ? (
                        <div className="row-actions">
                          {source === "localOnly" ? (
                            <button
                              type="button"
                              className="btn ghost compact"
                              disabled={busy}
                              onClick={() => onImportNames([entry.name])}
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
                                onClick={() => onMigrateNames([entry.name])}
                              >
                                迁移
                              </button>
                              <button
                                type="button"
                                className="btn ghost compact"
                                disabled={busy}
                                onClick={() => onCopyNames([entry.name])}
                              >
                                复制
                              </button>
                            </>
                          ) : null}
                          {client.writable ? (
                            <button
                              type="button"
                              className="btn ghost danger compact"
                              disabled={busy}
                              onClick={() => onDeleteNames([entry.name])}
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
  );
}
