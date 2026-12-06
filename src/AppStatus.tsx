export type StatusTone = "error" | "warn" | "info";

export type StatusNotice = {
  id: number;
  text: string;
  tone: StatusTone;
};

type Props = {
  progress: string | null;
  notices: StatusNotice[];
  onDismiss: (id: number) => void;
  onDismissAll: () => void;
};

export default function AppStatus({
  progress,
  notices,
  onDismiss,
  onDismissAll,
}: Props) {
  if (!progress && notices.length === 0) {
    return null;
  }

  return (
    <div className="app-status" aria-live="polite">
      {progress ? (
        <div className="app-status-card app-status-progress" role="status">
          <span className="app-status-spinner" aria-hidden />
          <span className="app-status-text">{progress}</span>
        </div>
      ) : null}
      {notices.map((notice) => (
        <div
          key={notice.id}
          className={`app-status-card app-status-${notice.tone}`}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          <span className="app-status-text">{notice.text}</span>
          <button
            type="button"
            className="app-status-close"
            aria-label="关闭"
            onClick={() => onDismiss(notice.id)}
          >
            关闭
          </button>
        </div>
      ))}
      {notices.length > 1 ? (
        <button
          type="button"
          className="app-status-clear-all"
          onClick={onDismissAll}
        >
          全部关闭
        </button>
      ) : null}
    </div>
  );
}
