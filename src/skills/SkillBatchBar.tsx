import type { OtherAgentTarget } from "./types";

type Props = {
  checkedCount: number;
  busy: boolean;
  writable: boolean;
  otherTargets: OtherAgentTarget[];
  targetAgentId: string | null;
  onTargetChange: (agentId: string | null) => void;
  onCopy: () => void;
  onMigrate: () => void;
  onDelete: () => void;
  /** Selected names that are cross-slot duplicates. */
  canDedupe: boolean;
  onDedupe: () => void;
  /** Selected names currently marked external / upgradable. */
  canCheckUpdates: boolean;
  onCheckUpdates: () => void;
  canUpgrade: boolean;
  onUpgrade: () => void;
};

export default function SkillBatchBar({
  checkedCount,
  busy,
  writable,
  otherTargets,
  targetAgentId,
  onTargetChange,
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

  const copyButtonLabel =
    otherTargets.length === 1
      ? `复制到 ${otherTargets[0].agent.displayName}`
      : "复制";
  const migrateButtonLabel =
    otherTargets.length === 1
      ? `迁移到 ${otherTargets[0].agent.displayName}`
      : "迁移";

  const hasPhaseC =
    canDedupe || canCheckUpdates || canUpgrade;
  if (!writable && otherTargets.length === 0 && !hasPhaseC) {
    return null;
  }

  return (
    <div className="transfer-toolbar batch-bar" role="toolbar" aria-label="批量操作">
      <span className="transfer-count">已选 {checkedCount}</span>
      {otherTargets.length > 1 ? (
        <label className="transfer-target">
          目标 Agent
          <select
            value={targetAgentId ?? ""}
            onChange={(event) => onTargetChange(event.target.value || null)}
          >
            <option value="">请选择</option>
            {otherTargets.map((target) => (
              <option key={target.agent.id} value={target.agent.id}>
                {target.agent.displayName}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {otherTargets.length > 0 ? (
        <>
          <button type="button" className="btn" disabled={busy} onClick={onCopy}>
            {copyButtonLabel}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || !writable}
            onClick={onMigrate}
          >
            {migrateButtonLabel}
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
