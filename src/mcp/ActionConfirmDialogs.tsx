import type {
  PendingLibraryMcpDelete,
  PendingMcpDelete,
  PendingMcpTransfer,
} from "./types";

export function McpLibraryDeleteConfirmDialog({
  pending,
  busy,
  onConfirm,
  onCancel,
}: {
  pending: PendingLibraryMcpDelete;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={busy ? undefined : onCancel}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-mcp-delete-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="library-mcp-delete-title" className="modal-title">
          确认从库删除
        </h3>
        <p className="modal-lead">
          将从库删除正文：{pending.serverNames.join("、")}
        </p>
        {pending.preview.warnings.length > 0 ? (
          <ul className="delete-warnings">
            {pending.preview.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : (
          <p className="hint">
            仅删除库里的 MCP 正文与密钥记录；各客户端配置不受影响。
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "删除中…" : "确认删除"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function McpDeleteConfirmDialog({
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
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={busy ? undefined : onCancel}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-delete-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="mcp-delete-title" className="modal-title">
          确认删除
        </h3>
        <p className="modal-lead">
          将从当前客户端配置中删除：{pending.serverNames.join("、")}
        </p>
        {pending.preview.warnings.length > 0 ? (
          <ul className="delete-warnings">
            {pending.preview.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : (
          <p className="hint">库里的正文默认保留，除非下方勾选同时从库删除。</p>
        )}
        {pending.serverNames.length === 1 && pending.inLibrary ? (
          <label className="also-delete-library">
            <input
              type="checkbox"
              checked={pending.alsoDeleteLibrary}
              onChange={(event) => onToggleAlsoDeleteLibrary(event.target.checked)}
            />
            同时从库删除正文
          </label>
        ) : null}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "删除中…" : "确认删除"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function McpTransferOverwriteDialog({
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
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={busy ? undefined : onCancel}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-transfer-overwrite-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="mcp-transfer-overwrite-title" className="modal-title">
          {pending.mode === "copy" ? "复制需确认覆盖" : "迁移需确认覆盖"}
        </h3>
        <p className="modal-lead">
          目标「{pending.targetLabel}」上已有同名但内容不同：
          {pending.needsConfirm.join("、")}
        </p>
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "处理中…" : "覆盖并继续"}
          </button>
        </div>
      </div>
    </div>
  );
}
