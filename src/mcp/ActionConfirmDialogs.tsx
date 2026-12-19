import TextDiffView from "../ui/TextDiffView";
import type {
  McpDiffSides,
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
          将删除库里的 MCP：{pending.serverNames.join("、")}
        </p>
        {pending.preview.warnings.length > 0 ? (
          <ul className="delete-warnings">
            {pending.preview.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : (
          <p className="hint">
            删除只动库里的 MCP 与密钥记录；各客户端配置不受影响。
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
          <p className="hint">
            删除只改这个客户端的配置；库里的 MCP 默认保留，除非下方勾选。
          </p>
        )}
        {pending.serverNames.length === 1 && pending.inLibrary ? (
          <label className="also-delete-library">
            <input
              type="checkbox"
              checked={pending.alsoDeleteLibrary}
              onChange={(event) => onToggleAlsoDeleteLibrary(event.target.checked)}
            />
            同时删除库里的 MCP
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
  copyDiffName,
  onSelectCopyDiffName,
  copyDiffSides,
  onConfirm,
  onCancel,
}: {
  pending: PendingMcpTransfer;
  busy: boolean;
  copyDiffName: string | null;
  onSelectCopyDiffName: (name: string) => void;
  copyDiffSides: McpDiffSides | null;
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
        className="modal-card modal-card-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-transfer-overwrite-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="mcp-transfer-overwrite-title" className="modal-title">
          {pending.mode === "copy" ? "复制需确认覆盖" : "迁移需确认覆盖"}
        </h3>
        <p className="modal-lead">
          目标「{pending.targetLabel}」上已有同名但内容不同。确认前不会改动目标。
        </p>
        <div className="skill-diff-block">
          <ul className="diff-file-list">
            {pending.needsConfirm.map((name) => (
              <li key={name}>
                <button
                  type="button"
                  className={
                    copyDiffName === name ? "diff-file-row selected" : "diff-file-row"
                  }
                  onClick={() => onSelectCopyDiffName(name)}
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
          {copyDiffSides ? (
            <TextDiffView
              leftLabel="来源"
              rightLabel="目标"
              leftText={copyDiffSides.libraryText}
              rightText={copyDiffSides.clientText}
            />
          ) : (
            <p className="hint">正在读取差异…</p>
          )}
        </div>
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
