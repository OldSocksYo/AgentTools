import type { OtherMcpTarget } from "./types";

type Props = {
  checkedCount: number;
  otherTargets: OtherMcpTarget[];
  targetClientId: string | null;
  onTargetChange: (clientId: string | null) => void;
  busy: boolean;
  onCopy: () => void;
  onMigrate: () => void;
  onDelete: () => void;
};

export default function McpBatchBar({
  checkedCount,
  otherTargets,
  targetClientId,
  onTargetChange,
  busy,
  onCopy,
  onMigrate,
  onDelete,
}: Props) {
  if (checkedCount < 1) {
    return null;
  }

  return (
    <div className="skills-batch-bar" role="toolbar" aria-label="批量操作">
      <span className="batch-count">已选 {checkedCount}</span>
      <label className="transfer-target">
        <span className="field-label">目标</span>
        <select
          value={targetClientId ?? ""}
          onChange={(event) => onTargetChange(event.target.value || null)}
          disabled={busy || otherTargets.length === 0}
        >
          <option value="">选择客户端</option>
          {otherTargets.map(({ client }) => (
            <option key={client.id} value={client.id}>
              {client.displayName}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="btn"
        disabled={busy || !targetClientId}
        onClick={onCopy}
      >
        复制
      </button>
      <button
        type="button"
        className="btn"
        disabled={busy || !targetClientId}
        onClick={onMigrate}
      >
        迁移
      </button>
      <button type="button" className="btn danger" disabled={busy} onClick={onDelete}>
        删除
      </button>
    </div>
  );
}
