type Props = {
  checkedCount: number;
  busy: boolean;
  writable: boolean;
  canTransfer: boolean;
  canImport: boolean;
  onImport: () => void;
  onCopy: () => void;
  onMigrate: () => void;
  onDelete: () => void;
  canDedupe: boolean;
  onDedupe: () => void;
  canCheckUpdates: boolean;
  onCheckUpdates: () => void;
  canUpgrade: boolean;
  onUpgrade: () => void;
};

export default function SkillBatchBar({
  checkedCount,
  busy,
  writable,
  canTransfer,
  canImport,
  onImport,
  onCopy,
  onMigrate,
  onDelete,
  canDedupe,
  onDedupe,
  canCheckUpdates,
  onCheckUpdates,
  canUpgrade,
  onUpgrade,
}: Props) {
  if (checkedCount < 1) {
    return null;
  }

  const hasPhaseC = canDedupe || canCheckUpdates || canUpgrade;
  if (!writable && !canTransfer && !canImport && !hasPhaseC) {
    return null;
  }

  return (
    <div className="batch-float" role="toolbar" aria-label="批量操作">
      <span className="transfer-count">已选 {checkedCount}</span>
      {canImport ? (
        <button type="button" className="btn primary" disabled={busy} onClick={onImport}>
          收入库
        </button>
      ) : null}
      {canTransfer ? (
        <>
          <button type="button" className="btn" disabled={busy} onClick={onCopy}>
            复制
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || !writable}
            onClick={onMigrate}
          >
            迁移
          </button>
        </>
      ) : null}
      {canDedupe ? (
        <button type="button" className="btn" disabled={busy} onClick={onDedupe}>
          去重清理
        </button>
      ) : null}
      {canCheckUpdates ? (
        <button type="button" className="btn" disabled={busy} onClick={onCheckUpdates}>
          检查更新
        </button>
      ) : null}
      {canUpgrade ? (
        <button type="button" className="btn primary" disabled={busy} onClick={onUpgrade}>
          升级
        </button>
      ) : null}
      {writable ? (
        <button type="button" className="btn danger" disabled={busy} onClick={onDelete}>
          删除
        </button>
      ) : null}
    </div>
  );
}
