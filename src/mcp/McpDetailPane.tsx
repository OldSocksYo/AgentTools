import { sourceLabel, sourceTone } from "./labels";
import type {
  McpClientScan,
  McpDiffSides,
  McpLibraryRow,
  PendingMcpDelete,
  PendingMcpTransfer,
  SelectedMcp,
} from "./types";

type Props = {
  viewMode: "library" | "client";
  clients: McpClientScan[];
  selected: SelectedMcp | null;
  libraryRow: McpLibraryRow | null;
  selectedClient: McpClientScan | null;
  busy: boolean;
  importAgents: Record<string, boolean>;
  onImportAgents: (next: Record<string, boolean>) => void;
  expectedAgents: Record<string, boolean>;
  onExpectedAgents: (next: Record<string, boolean>) => void;
  expectedMachinesText: string;
  onExpectedMachinesText: (text: string) => void;
  diff: McpDiffSides | null;
  onImport: () => void;
  onSaveExpected: () => void;
  onInstall: () => void;
  onOverwrite: () => void;
  onAdopt: () => void;
  onLibraryInstall?: (clientId: string) => void;
  onLibraryInspect?: (clientId: string) => void;
  pendingDelete: PendingMcpDelete | null;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onToggleAlsoDeleteLibrary: (checked: boolean) => void;
  pendingTransfer: PendingMcpTransfer | null;
  onConfirmTransferOverwrite: () => void;
  onCancelTransfer: () => void;
};

export default function McpDetailPane(props: Props) {
  const drawerOpen = Boolean(props.pendingDelete || props.pendingTransfer);

  return (
    <section className="skills-detail-pane">
      {!props.selected && !drawerOpen ? (
        <div className="detail-empty">
          <p className="empty">在中间列表点选一个 MCP server，查看差异与安装操作</p>
        </div>
      ) : null}

      {props.selected && !drawerOpen ? <DetailBody {...props} selected={props.selected} /> : null}

      {drawerOpen ? (
        <div className="detail-drawer" role="dialog" aria-modal="true">
          {props.pendingDelete ? (
            <DeleteConfirm
              pending={props.pendingDelete}
              busy={props.busy}
              onConfirm={props.onConfirmDelete}
              onCancel={props.onCancelDelete}
              onToggleAlsoDeleteLibrary={props.onToggleAlsoDeleteLibrary}
            />
          ) : null}
          {props.pendingTransfer ? (
            <TransferConfirm
              pending={props.pendingTransfer}
              busy={props.busy}
              onConfirm={props.onConfirmTransferOverwrite}
              onCancel={props.onCancelTransfer}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function DetailBody(props: Props & { selected: SelectedMcp }) {
  const { selected, libraryRow, viewMode, clients } = props;
  const source = selected.source;

  return (
    <div className="detail-body">
      <header className="detail-header">
        <h3 className="detail-title">{selected.entry.name}</h3>
        <span className={`status-tag tone-${sourceTone(source)}`}>{sourceLabel(source)}</span>
      </header>

      {viewMode === "library" && libraryRow ? (
        <section className="detail-section">
          <h4 className="detail-section-title">各客户端状态</h4>
          <ul className="expected-agent-list">
            {clients.map((client) => {
              const status = libraryRow.clientStatuses[client.id] ?? "absent";
              return (
                <li key={client.id} className="expected-agent-row">
                  <span>{client.displayName}</span>
                  <span className={`status-tag compact tone-${sourceTone(status === "absent" ? "notInstalled" : status)}`}>
                    {status === "absent" ? "未期望" : sourceLabel(status)}
                  </span>
                  {status === "notInstalled" && client.writable ? (
                    <button
                      type="button"
                      className="btn compact"
                      disabled={props.busy}
                      onClick={() => props.onLibraryInstall?.(client.id)}
                    >
                      安装
                    </button>
                  ) : null}
                  {status === "modified" ? (
                    <button
                      type="button"
                      className="btn compact"
                      disabled={props.busy}
                      onClick={() => props.onLibraryInspect?.(client.id)}
                    >
                      查看差异
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {source === "localOnly" ? (
        <section className="detail-section">
          <h4 className="detail-section-title">收入库</h4>
          <p className="detail-hint">写入库正文；密钥会留在本机凭据，不进库同步。</p>
          <ul className="expected-agent-list">
            {clients.map((client) => (
              <li key={client.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={Boolean(props.importAgents[client.id])}
                    onChange={(event) =>
                      props.onImportAgents({
                        ...props.importAgents,
                        [client.id]: event.target.checked,
                      })
                    }
                  />
                  {client.displayName}
                </label>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn primary"
            disabled={props.busy}
            onClick={props.onImport}
          >
            收入库
          </button>
        </section>
      ) : null}

      {(source === "consistent" ||
        source === "modified" ||
        source === "notInstalled" ||
        viewMode === "library") &&
      selected.entry.inLibrary ? (
        <section className="detail-section">
          <h4 className="detail-section-title">期望安装</h4>
          <ul className="expected-agent-list">
            {clients.map((client) => (
              <li key={client.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={Boolean(props.expectedAgents[client.id])}
                    onChange={(event) =>
                      props.onExpectedAgents({
                        ...props.expectedAgents,
                        [client.id]: event.target.checked,
                      })
                    }
                  />
                  {client.displayName}
                </label>
              </li>
            ))}
          </ul>
          <label className="machines-field">
            <span className="field-label">机器名（可选，逗号分隔）</span>
            <input
              value={props.expectedMachinesText}
              onChange={(event) => props.onExpectedMachinesText(event.target.value)}
              placeholder="留空 = 所有机器"
            />
          </label>
          <button
            type="button"
            className="btn"
            disabled={props.busy}
            onClick={props.onSaveExpected}
          >
            保存期望安装
          </button>
        </section>
      ) : null}

      {viewMode === "client" && source === "notInstalled" ? (
        <section className="detail-section">
          <button
            type="button"
            className="btn primary"
            disabled={props.busy || !props.selectedClient?.writable}
            onClick={props.onInstall}
          >
            安装
          </button>
        </section>
      ) : null}

      {viewMode === "client" && source === "modified" ? (
        <section className="detail-section">
          <h4 className="detail-section-title">有改动</h4>
          <div className="detail-actions">
            <button
              type="button"
              className="btn primary"
              disabled={props.busy || !props.selectedClient?.writable}
              onClick={props.onOverwrite}
            >
              用库覆盖
            </button>
            <button
              type="button"
              className="btn"
              disabled={props.busy}
              onClick={props.onAdopt}
            >
              采纳进库
            </button>
          </div>
          {props.diff ? (
            <div className="mcp-diff">
              <div>
                <h5 className="detail-section-title">库</h5>
                <pre className="mcp-json-preview">{props.diff.libraryText}</pre>
              </div>
              <div>
                <h5 className="detail-section-title">客户端</h5>
                <pre className="mcp-json-preview">{props.diff.clientText}</pre>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="detail-section">
        <h4 className="detail-section-title">定义预览（密钥已打码）</h4>
        <pre className="mcp-json-preview">
          {viewMode === "library" && libraryRow
            ? libraryRow.maskedDefinition
            : selected.entry.maskedDefinition}
        </pre>
      </section>
    </div>
  );
}

function DeleteConfirm({
  pending,
  busy,
  onConfirm,
  onCancel,
  onToggleAlsoDeleteLibrary,
}: {
  pending: PendingMcpDelete;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onToggleAlsoDeleteLibrary: (checked: boolean) => void;
}) {
  return (
    <div className="drawer-body">
      <h3 className="detail-title">确认删除</h3>
      <p className="detail-hint">将从当前客户端配置中删除：{pending.serverNames.join("、")}</p>
      {pending.preview.warnings.length > 0 ? (
        <ul className="warning-list">
          {pending.preview.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}
      {pending.serverNames.length === 1 ? (
        <label>
          <input
            type="checkbox"
            checked={pending.alsoDeleteLibrary}
            onChange={(event) => onToggleAlsoDeleteLibrary(event.target.checked)}
          />
          同时从库删除正文
        </label>
      ) : null}
      <div className="detail-actions">
        <button type="button" className="btn danger" disabled={busy} onClick={onConfirm}>
          删除
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}

function TransferConfirm({
  pending,
  busy,
  onConfirm,
  onCancel,
}: {
  pending: PendingMcpTransfer;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="drawer-body">
      <h3 className="detail-title">
        {pending.mode === "copy" ? "复制需确认覆盖" : "迁移需确认覆盖"}
      </h3>
      <p className="detail-hint">
        目标「{pending.targetLabel}」上已有同名但内容不同：
        {pending.needsConfirm.join("、")}
      </p>
      <div className="detail-actions">
        <button type="button" className="btn primary" disabled={busy} onClick={onConfirm}>
          覆盖并继续
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}
