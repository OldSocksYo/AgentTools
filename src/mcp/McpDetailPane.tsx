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
  selected: SelectedMcp | null;
  libraryRow: McpLibraryRow | null;
  selectedClient: McpClientScan | null;
  busy: boolean;
  diff: McpDiffSides | null;
  onInstall: () => void;
  onOverwrite: () => void;
  onAdopt: () => void;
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
          <p className="empty">在中间列表点选一个 MCP server，查看预览与差异</p>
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
  const { selected, libraryRow, viewMode } = props;
  const source = selected.source;

  return (
    <div className="detail-body">
      <header className="detail-header">
        <h3 className="detail-title">{selected.entry.name}</h3>
        <span className={`status-tag tone-${sourceTone(source)}`}>{sourceLabel(source)}</span>
      </header>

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
      {pending.serverNames.length === 1 && pending.inLibrary ? (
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
