type Props = {
  checkedCount: number;
  busy: boolean;
  writable?: boolean;
  canTransfer?: boolean;
  canImport?: boolean;
  onImport?: () => void;
  onCopy?: () => void;
  onMigrate?: () => void;
  onDelete?: () => void;
  canDeleteLibrary?: boolean;
  onDeleteLibrary?: () => void;
};

export default function McpBatchBar({
  checkedCount,
  busy,
  writable = false,
  canTransfer = false,
  canImport = false,
  onImport,
  onCopy,
  onMigrate,
  onDelete,
  canDeleteLibrary = false,
  onDeleteLibrary,
}: Props) {
  if (checkedCount < 1) {
    return null;
  }

  if (!writable && !canTransfer && !canImport && !canDeleteLibrary) {
    return null;
  }

  return (
    <div className="batch-float" role="toolbar" aria-label="批量操作">
      <span className="transfer-count">已选 {checkedCount}</span>
      {canImport && onImport ? (
        <button type="button" className="btn primary" disabled={busy} onClick={onImport}>
          收入库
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
