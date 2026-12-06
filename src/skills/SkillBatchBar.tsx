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
  /** Upgradable items in current view even when nothing is checked. */
  upgradableCount?: number;
  onUpgradeAll?: () => void;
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
  upgradableCount = 0,
  onUpgradeAll,
}: Props) {
  const showUpgradeAll =
    upgradableCount > 0 && !canUpgrade && typeof onUpgradeAll === "function";
  const hasSelectionActions =
    checkedCount >= 1 &&
    (writable || canTransfer || canImport || canDedupe || canCheckUpdates || canUpgrade);

  if (!hasSelectionActions && !showUpgradeAll) {
    return null;
  }

  return (
    <div className="batch-float" role="toolbar" aria-label="批量操作">
      {checkedCount >= 1 ? (
        <span className="transfer-count">已选 {checkedCount}</span>
      ) : (
        <span className="transfer-count">发现可升级 {upgradableCount}</span>
      )}
      {canImport ? (
        <button type="button" className="btn primary" disabled={busy} onClick={onImport}>
          收入库
        </button>
      ) : null}
      {canUpgrade ? (
        <button type="button" className="btn primary" disabled={busy} onClick={onUpgrade}>
          升级
        </button>
      ) : null}
      {showUpgradeAll ? (
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={onUpgradeAll}
        >
          升级全部可升级 {upgradableCount}
        </button>
      ) : null}
      {canTransfer ? (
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
      {canDedupe ? (
        <button type="button" className="btn secondary" disabled={busy} onClick={onDedupe}>
          去重清理
        </button>
      ) : null}
      {canCheckUpdates ? (
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={onCheckUpdates}
        >
          检查更新
        </button>
      ) : null}
      {writable && checkedCount >= 1 ? (
        <button type="button" className="btn danger" disabled={busy} onClick={onDelete}>
          删除
        </button>
      ) : null}
    </div>
  );
}
