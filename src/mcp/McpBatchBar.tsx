type Props = {
  checkedCount: number;
  busy: boolean;
  writable?: boolean;
  canTransfer?: boolean;
  canImport?: boolean;
  onImport?: () => void;
  canOverwrite?: boolean;
  onOverwrite?: () => void;
  canAdopt?: boolean;
  onAdopt?: () => void;
  onCopy?: () => void;
  onMigrate?: () => void;
  onDelete?: () => void;
  canDeleteLibrary?: boolean;
  onDeleteLibrary?: () => void;
  canInstall?: boolean;
  onInstall?: () => void;
  selectAll?: {
    checked: boolean;
    indeterminate: boolean;
    onChange: (checked: boolean) => void;
  };
};

export default function McpBatchBar({
  checkedCount,
  busy,
  writable = false,
  canTransfer = false,
  canImport = false,
  onImport,
  canOverwrite = false,
  onOverwrite,
  canAdopt = false,
  onAdopt,
  onCopy,
  onMigrate,
  onDelete,
  canDeleteLibrary = false,
  onDeleteLibrary,
  canInstall = false,
  onInstall,
  selectAll,
}: Props) {
  if (checkedCount < 1) {
    return null;
  }

  if (
    !writable &&
    !canTransfer &&
    !canImport &&
    !canOverwrite &&
    !canAdopt &&
    !canDeleteLibrary &&
    !canInstall
  ) {
    return null;
  }

  return (
    <div className="batch-float" role="toolbar" aria-label="批量操作">
      {selectAll ? (
        <label className="list-select-all">
          <input
            type="checkbox"
            checked={selectAll.checked}
            ref={(el) => {
              if (el) {
                el.indeterminate = selectAll.indeterminate;
              }
            }}
            onChange={(event) => selectAll.onChange(event.target.checked)}
          />
          <span>全选</span>
        </label>
      ) : null}
      <span className="transfer-count">已选 {checkedCount}</span>
      {canInstall && onInstall ? (
        <button type="button" className="btn primary" disabled={busy} onClick={onInstall}>
          安装
        </button>
      ) : null}
      {canImport && onImport ? (
        <button type="button" className="btn primary" disabled={busy} onClick={onImport}>
          保存到 MCP 库
        </button>
      ) : null}
      {canOverwrite && onOverwrite ? (
        <button type="button" className="btn primary" disabled={busy || !writable} onClick={onOverwrite}>
          用 MCP 库的版本替换
        </button>
      ) : null}
      {canAdopt && onAdopt ? (
        <button type="button" className="btn secondary" disabled={busy} onClick={onAdopt}>
          写回 MCP 库
        </button>
      ) : null}
      {canTransfer && onCopy && onMigrate ? (
        <>
          <button type="button" className="btn secondary" disabled={busy} onClick={onCopy}>
            复制
          </button>
          <button
            type="button"
            className="btn secondary"
            disabled={busy || !writable}
            onClick={onMigrate}
          >
            迁移
          </button>
        </>
      ) : null}
      {writable && onDelete ? (
        <button type="button" className="btn danger" disabled={busy} onClick={onDelete}>
          删除
        </button>
      ) : null}
      {canDeleteLibrary && onDeleteLibrary ? (
        <button
          type="button"
          className="btn danger"
          disabled={busy}
          onClick={onDeleteLibrary}
        >
          删除
        </button>
      ) : null}
    </div>
  );
}
