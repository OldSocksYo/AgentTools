import { useState } from "react";

type Props = {
  path: string;
  suffix?: string;
};

/** Path stays collapsed until asked; copy is available once revealed. */
export default function PathReveal({ path, suffix }: Props) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = suffix ? `${path}${suffix}` : path;

  if (!path) {
    return null;
  }

  if (!open) {
    return (
      <button
        type="button"
        className="btn ghost compact path-reveal-toggle"
        title={text}
        onClick={() => setOpen(true)}
      >
        路径
      </button>
    );
  }

  return (
    <div className="path-reveal">
      <span className="list-context-path" title={text}>
        {text}
      </span>
      <button
        type="button"
        className="btn ghost compact"
        onClick={() => {
          void navigator.clipboard.writeText(path).then(
            () => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1200);
            },
            () => undefined,
          );
        }}
      >
        {copied ? "已复制" : "复制"}
      </button>
      <button
        type="button"
        className="btn ghost compact"
        onClick={() => setOpen(false)}
      >
        收起
      </button>
    </div>
  );
}
