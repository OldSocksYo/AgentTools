import { diffLines } from "./textDiff";

type Props = {
  leftLabel: string;
  rightLabel: string;
  leftText: string;
  rightText: string;
};

export default function TextDiffView({
  leftLabel,
  rightLabel,
  leftText,
  rightText,
}: Props) {
  const lines = diffLines(leftText, rightText);
  const changed = lines.some((line) => line.type !== "equal");

  return (
    <div className="text-diff">
      <div className="text-diff-legend" aria-hidden>
        <span className="text-diff-legend-item tone-remove">− {leftLabel}</span>
        <span className="text-diff-legend-item tone-add">+ {rightLabel}</span>
      </div>
      {!changed ? (
        <p className="hint">两边文本相同（可能是换行或空白以外无差异）。</p>
      ) : (
        <pre className="text-diff-body" tabIndex={0}>
          {lines.map((line, index) => (
            <span
              key={`${line.type}-${index}`}
              className={`text-diff-line tone-${line.type}`}
            >
              <span className="text-diff-prefix" aria-hidden>
                {line.type === "remove" ? "−" : line.type === "add" ? "+" : " "}
              </span>
              <span className="text-diff-text">{line.text || " "}</span>
              {"\n"}
            </span>
          ))}
        </pre>
      )}
    </div>
  );
}
