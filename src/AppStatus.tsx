import { useEffect, useRef } from "react";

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

function autoDismissMs(tone: StatusTone): number {
  switch (tone) {
    case "info":
      return 5_000;
    case "warn":
      return 0;
    case "error":
      return 12_000;
  }
}

export default function AppStatus({
  progress,
  notices,
  onDismiss,
  onDismissAll,
}: Props) {
  const scheduledRef = useRef(new Map<number, number>());

  useEffect(() => {
    const scheduled = scheduledRef.current;
    const live = new Set(notices.map((n) => n.id));
    for (const [id, timer] of scheduled) {
      if (!live.has(id)) {
        window.clearTimeout(timer);
        scheduled.delete(id);
      }
    }
    for (const notice of notices) {
      if (scheduled.has(notice.id)) {
        continue;
      }
      const delay = autoDismissMs(notice.tone);
      if (delay <= 0) {
        continue;
      }
      const timer = window.setTimeout(() => {
        scheduled.delete(notice.id);
        onDismiss(notice.id);
      }, delay);
      scheduled.set(notice.id, timer);
    }
  }, [notices, onDismiss]);

  useEffect(() => {
    return () => {
      for (const timer of scheduledRef.current.values()) {
        window.clearTimeout(timer);
      }
      scheduledRef.current.clear();
    };
  }, []);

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
