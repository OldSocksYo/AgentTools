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
  canDedupe?: boolean;
  onDedupe?: () => void;
  canCheckUpdates?: boolean;
  onCheckUpdates?: () => void;
  canUpgrade?: boolean;
  onUpgrade?: () => void;
  /** Upgradable items in current view even when nothing is checked. */
  upgradableCount?: number;
  onUpgradeAll?: () => void;
  canInstall?: boolean;
  onInstall?: () => void;
};

export default function SkillBatchBar({
  checkedCount,
  busy,
  writable = false,
  canTransfer = false,
  canImport = false,
  onImport,
  onCopy,
  onMigrate,
  onDelete,
  canDedupe = false,
  onDedupe,
  canCheckUpdates = false,
  onCheckUpdates,
  canUpgrade = false,
  onUpgrade,
  upgradableCount = 0,
  onUpgradeAll,
  canInstall = false,
  onInstall,
}: Props) {
  const showUpgradeAll =
    upgradableCount > 0 && !canUpgrade && typeof onUpgradeAll === "function";
  const hasSelectionActions =
    checkedCount >= 1 &&
    (writable ||
      canTransfer ||
      canImport ||
      canDedupe ||
      canCheckUpdates ||
      canUpgrade ||
      canInstall);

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
      {canInstall && onInstall ? (
        <button type="button" className="btn primary" disabled={busy} onClick={onInstall}>
          安装
        </button>
      ) : null}
      {canImport && onImport ? (
        <button type="button" className="btn primary" disabled={busy} onClick={onImport}>
          收入库
        </button>
      ) : null}
      {canUpgrade && onUpgrade ? (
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
      {canDedupe && onDedupe ? (
        <button type="button" className="btn secondary" disabled={busy} onClick={onDedupe}>
          去重清理
        </button>
      ) : null}
      {canCheckUpdates && onCheckUpdates ? (
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={onCheckUpdates}
        >
          检查更新
        </button>
      ) : null}
      {writable && checkedCount >= 1 && onDelete ? (
        <button type="button" className="btn danger" disabled={busy} onClick={onDelete}>
          删除
        </button>
      ) : null}
    </div>
  );
}
