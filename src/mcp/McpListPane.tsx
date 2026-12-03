import type { RefObject } from "react";
import { MCP_STATUS_FILTERS, sourceLabel, sourceTone } from "./labels";
import McpBatchBar from "./McpBatchBar";
import type {
  McpClientScan,
  McpEntry,
  McpGroup,
  McpLibraryRow,
  McpStatusFilter,
  OtherMcpTarget,
  SelectedMcp,
} from "./types";

type LibraryProps = {
  mode: "library";
  rows: McpLibraryRow[];
  clients: McpClientScan[];
  selectedName: string | null;
  onOpen: (row: McpLibraryRow) => void;
};

type ClientProps = {
  mode: "client";
  client: McpClientScan | null;
  groups: McpGroup[];
  folded: Record<string, boolean>;
  onToggleFold: (key: string) => void;
  selected: SelectedMcp | null;
  checked: Record<string, boolean>;
  onToggleChecked: (name: string, checked: boolean) => void;
  onOpenEntry: (entry: McpEntry, source: string) => void;
  otherTargets: OtherMcpTarget[];
  targetClientId: string | null;
  onTargetChange: (clientId: string | null) => void;
  busy: boolean;
  onCopy: () => void;
  onMigrate: () => void;
  onDelete: () => void;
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

export default function McpListPane(props: Props) {
  const checkedCount =
    props.mode === "client" ? Object.values(props.checked).filter(Boolean).length : 0;

  return (
    <section className="skills-list-pane">
      <div className="skills-command">
        <div className="skills-toolbar">
          {props.mode === "client" && props.client ? (
            <div className="slot-path" title={props.client.configPath}>
              {props.client.format === "toml" ? "TOML" : "JSON"} · {props.client.configPath}
              {props.client.writable ? "" : " · 只读"}
            </div>
          ) : (
            <div className="slot-path">库内全部 MCP</div>
          )}
          <label className="name-filter">
            <span className="field-label">搜索</span>
            <input
              ref={props.nameFilterRef}
              value={props.nameQuery}
              onChange={(event) => props.onNameQuery(event.target.value)}
              placeholder="server 名"
            />
          </label>
        </div>
        <div className="status-filter-row" role="group" aria-label="状态筛选">
          {MCP_STATUS_FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              className={
                props.statusFilter === filter.id
                  ? "status-chip selected"
                  : "status-chip"
              }
              onClick={() => props.onStatusFilter(filter.id)}
            >
              {filter.label}
            </button>
          ))}
        </div>
        {props.mode === "client" ? (
          <McpBatchBar
            checkedCount={checkedCount}
            otherTargets={props.otherTargets}
            targetClientId={props.targetClientId}
            onTargetChange={props.onTargetChange}
            busy={props.busy}
            onCopy={props.onCopy}
            onMigrate={props.onMigrate}
            onDelete={props.onDelete}
          />
        ) : null}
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
                .map((row) => {
                  const selected = props.selectedName === row.name;
                  return (
                    <li key={row.name}>
                      <button
                        type="button"
                        className={selected ? "skill-row selected" : "skill-row"}
                        onClick={() => props.onOpen(row)}
                      >
                        <span className="skill-row-main">
                          <span
                            className={`status-dot tone-${sourceTone(row.summarySource)}`}
                            aria-hidden
                          />
                          <span className="skill-name">{row.name}</span>
                        </span>
                        <span className={`status-tag tone-${sourceTone(row.summarySource)}`}>
                          {sourceLabel(row.summarySource)}
                        </span>
                      </button>
                      {Object.keys(row.clientStatuses).length > 0 ? (
                        <div className="library-status-matrix">
                          {props.clients.map((client) => {
                            const status = row.clientStatuses[client.id];
                            if (!status) {
                              return null;
                            }
                            return (
                              <span
                                key={client.id}
                                className={`status-tag compact tone-${sourceTone(status)}`}
                                title={client.displayName}
                              >
                                {client.displayName}·{sourceLabel(status)}
                              </span>
                            );
                          })}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
            </ul>
          )
        ) : !props.client ? (
          <p className="empty">在左侧选择一个已登记的 MCP 客户端</p>
        ) : props.groups.length === 0 ? (
          <p className="empty">
            此客户端没有匹配的 MCP。清空搜索或换状态筛选后再试。
          </p>
        ) : (
          props.groups.map((group) => {
            const key = `${props.client!.id}|${group.source}`;
            const folded = props.folded[key] ?? group.foldedByDefault;
            const visible = passesFilter(group.source, props.statusFilter)
              ? group.servers
              : [];
            if (visible.length === 0) {
              return null;
            }
            return (
              <section key={key} className="skill-group">
                <button
                  type="button"
                  className="skill-group-toggle"
                  aria-expanded={!folded}
                  onClick={() => props.onToggleFold(key)}
                >
                  <span className={`status-dot tone-${sourceTone(group.source)}`} aria-hidden />
                  {sourceLabel(group.source)}
                  <span className="group-count">{visible.length}</span>
                  <span className="fold-mark">{folded ? "▸" : "▾"}</span>
                </button>
                {!folded ? (
                  <ul className="skill-flat-list">
                    {visible.map((entry) => {
                      const selected =
                        props.selected?.entry.name === entry.name &&
                        props.selected.source === group.source;
                      return (
                        <li key={entry.name}>
                          <label className="skill-check-row">
                            <input
                              type="checkbox"
                              checked={Boolean(props.checked[entry.name])}
                              onChange={(event) =>
                                props.onToggleChecked(entry.name, event.target.checked)
                              }
                            />
                            <button
                              type="button"
                              className={selected ? "skill-row selected" : "skill-row"}
                              onClick={() => props.onOpenEntry(entry, group.source)}
                            >
                              <span className="skill-row-main">
                                <span className="skill-name">{entry.name}</span>
                              </span>
                              <span
                                className={`status-tag tone-${sourceTone(group.source)}`}
                              >
                                {sourceLabel(group.source)}
                              </span>
                            </button>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </section>
            );
          })
        )}
      </div>
    </section>
  );
}
