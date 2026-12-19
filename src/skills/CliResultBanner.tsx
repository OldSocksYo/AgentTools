import { useState } from "react";

type Props = {
  warnings: string[];
  message: string | null;
  onDismiss: () => void;
};

/** Page-level dump from the last `npx skills` check/update/repair. Not skill-specific. */
export default function CliResultBanner(props: Props) {
  const [expanded, setExpanded] = useState(false);
  const hasWarnings = props.warnings.length > 0;
  const hasMessage = Boolean(props.message?.trim());
  if (!hasWarnings && !hasMessage) {
    return null;
  }

  const summary = hasWarnings
    ? props.warnings.length === 1
      ? props.warnings[0]
      : `${props.warnings.length} 条 CLI 警告`
    : "最近命令有输出";

  return (
    <div className="cli-result-banner" role="status">
      <div className="cli-result-banner-head">
        <strong className="cli-result-banner-title">最近命令输出</strong>
        <p className="cli-result-banner-summary" title={hasWarnings ? props.warnings.join("\n") : undefined}>
          {summary}
        </p>
        <div className="cli-result-banner-actions">
          {hasMessage ? (
            <button
              type="button"
              className="btn ghost compact"
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? "收起原文" : "查看原文"}
            </button>
          ) : null}
          <button
            type="button"
            className="btn ghost compact"
            onClick={props.onDismiss}
          >
            关闭
          </button>
        </div>
      </div>
      {hasWarnings && props.warnings.length > 1 ? (
        <ul className="cli-warnings">
          {props.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}
      {expanded && hasMessage ? <pre className="cli-output">{props.message}</pre> : null}
    </div>
  );
}
