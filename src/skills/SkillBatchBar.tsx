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
  canUpgrade?: boolean;
  onUpgrade?: () => void;
  /** Upgradable items in current view even when nothing is checked. */
  upgradableCount?: number;
  onUpgradeAll?: () => void;
  /** Hides the no-selection upgrade prompt until the next check. */
  onDismissUpgradeAll?: () => void;
  canInstall?: boolean;
  onInstall?: () => void;
  /** Library mode: delete selected library bodies. */
  canDeleteLibrary?: boolean;
  onDeleteLibrary?: () => void;
  canDedupe?: boolean;
  onDedupe?: () => void;
};

export default function SkillBatchBar({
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
  canUpgrade = false,
  onUpgrade,
  upgradableCount = 0,
  onUpgradeAll,
  onDismissUpgradeAll,
  canInstall = false,
  onInstall,
  canDeleteLibrary = false,
  onDeleteLibrary,
  canDedupe = false,
  onDedupe,
}: Props) {
  const showUpgradeAll =
    upgradableCount > 0 && !canUpgrade && typeof onUpgradeAll === "function";
  const hasSelectionActions =
    checkedCount >= 1 &&
    (writable ||
      canTransfer ||
      canImport ||
      canOverwrite ||
      canAdopt ||
      canUpgrade ||
      canInstall ||
      canDeleteLibrary ||
      canDedupe);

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
      {canOverwrite && onOverwrite ? (
        <button type="button" className="btn primary" disabled={busy || !writable} onClick={onOverwrite}>
          用库覆盖
        </button>
      ) : null}
      {canAdopt && onAdopt ? (
        <button type="button" className="btn secondary" disabled={busy} onClick={onAdopt}>
          写回库
        </button>
      ) : null}
      {canUpgrade && onUpgrade ? (
        <button type="button" className="btn primary" disabled={busy} onClick={onUpgrade}>
          升级
        </button>
      ) : null}
      {canDedupe && onDedupe && checkedCount >= 1 ? (
        <button type="button" className="btn secondary" disabled={busy} onClick={onDedupe}>
          去重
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
      {showUpgradeAll && checkedCount < 1 && onDismissUpgradeAll ? (
        <button
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={onDismissUpgradeAll}
        >
          关闭
        </button>
      ) : null}
      {canTransfer && checkedCount >= 1 && onCopy && onMigrate ? (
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
      {writable && checkedCount >= 1 && onDelete ? (
        <button type="button" className="btn danger" disabled={busy} onClick={onDelete}>
          删除
        </button>
      ) : null}
      {canDeleteLibrary && checkedCount >= 1 && onDeleteLibrary ? (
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
