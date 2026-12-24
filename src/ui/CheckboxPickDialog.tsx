import { useEffect, useState, type ReactNode } from "react";

export type CheckboxPickItem = {
  id: string;
  label: string;
  /** Full text for hover when label is abbreviated. */
  title?: string;
};

type Props = {
  titleId: string;
  title: string;
  lead: ReactNode;
  items: CheckboxPickItem[];
  emptyText: string;
  /** When this value changes, selection is re-initialized from defaultSelectedIds. */
  resetKey: unknown;
  defaultSelectedIds: string[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (selectedIds: string[]) => void;
  confirmLabel: string;
  busyLabel: string;
  /** When true, primary stays disabled until at least one box is checked. */
  requireSelection?: boolean;
  extra?: ReactNode;
};

export default function CheckboxPickDialog({
  titleId,
  title,
  lead,
  items,
  emptyText,
  resetKey,
  defaultSelectedIds,
  busy,
  onCancel,
  onConfirm,
  confirmLabel,
  busyLabel,
  requireSelection = false,
  extra,
}: Props) {
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const defaultsKey = defaultSelectedIds.join("\0");
  const itemsKey = items.map((item) => item.id).join("\0");

  useEffect(() => {
    const defaults = new Set(defaultSelectedIds);
    const next: Record<string, boolean> = {};
    for (const item of items) {
      next[item.id] = defaults.has(item.id);
    }
    setPicked(next);
  }, [resetKey, defaultsKey, itemsKey, defaultSelectedIds, items]);

  const selectedIds = Object.entries(picked)
    .filter(([, on]) => on)
    .map(([id]) => id);

  const confirmDisabled =
    busy || (requireSelection && selectedIds.length === 0);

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
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id={titleId} className="modal-title">
          {title}
        </h3>
        <p className="modal-lead">{lead}</p>
        {items.length === 0 ? (
          <p className="empty">{emptyText}</p>
        ) : (
          <ul className="agent-check-list">
            {items.map((item) => (
              <li key={item.id}>
                <label className="agent-check" title={item.title ?? item.label}>
                  <input
                    type="checkbox"
                    checked={picked[item.id] ?? false}
                    onChange={(event) =>
                      setPicked((prev) => ({
                        ...prev,
                        [item.id]: event.target.checked,
                      }))
                    }
                  />
                  <span>{item.label}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {extra}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={confirmDisabled}
            onClick={() => onConfirm(selectedIds)}
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
