type Props = {
  titleId: string;
  title: string;
  lead: string;
  stays: string;
  busy: boolean;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
};

export default function ConfirmActionDialog({
  titleId,
  title,
  lead,
  stays,
  busy,
  confirmLabel,
  onConfirm,
  onCancel,
}: Props) {
  return (
    <div className="modal-backdrop" role="presentation" onClick={busy ? undefined : onCancel}>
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
        <p className="modal-lead">{stays}</p>
        <div className="modal-actions">
          <button type="button" className="btn secondary" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={onConfirm}>
            {busy ? "处理中…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
