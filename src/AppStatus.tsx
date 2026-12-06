type Props = {
  progress: string | null;
  errors: string[];
  onDismissError: (index: number) => void;
  onDismissAllErrors: () => void;
};

export default function AppStatus({
  progress,
  errors,
  onDismissError,
  onDismissAllErrors,
}: Props) {
  if (!progress && errors.length === 0) {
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
      {errors.map((message, index) => (
        <div
          key={`${index}-${message.slice(0, 24)}`}
          className="app-status-card app-status-error"
          role="alert"
        >
          <span className="app-status-text">{message}</span>
          <button
            type="button"
            className="app-status-close"
            aria-label="关闭报错"
            onClick={() => onDismissError(index)}
          >
            关闭
          </button>
        </div>
      ))}
      {errors.length > 1 ? (
        <button
          type="button"
          className="app-status-clear-all"
          onClick={onDismissAllErrors}
        >
          全部关闭
        </button>
      ) : null}
    </div>
  );
}
