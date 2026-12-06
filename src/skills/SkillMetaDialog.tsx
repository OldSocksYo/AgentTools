import { useEffect, useState } from "react";
import type { LibrarySkillRow, SkillScope } from "./types";

type Props = {
  row: LibrarySkillRow;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (input: {
    scope: SkillScope;
    project: string;
    note: string;
    expires: string;
  }) => void;
};

export default function SkillMetaDialog({
  row,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [scope, setScope] = useState<SkillScope>("global");
  const [project, setProject] = useState("");
  const [note, setNote] = useState("");
  const [expires, setExpires] = useState("");

  useEffect(() => {
    const next =
      row.scope === "project" || row.scope === "temp" ? row.scope : "global";
    setScope(next);
    setProject(row.scopeProject || "");
    setNote(row.scopeNote || "");
    setExpires(row.scopeExpires || "");
  }, [row]);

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
        aria-labelledby="skill-meta-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="skill-meta-title" className="modal-title">
          用途标记 · {row.name}
        </h3>
        <p className="modal-lead">
          记在库侧元数据里，不改 SKILL.md 正文。用于筛选与区分通用 / 项目 / 临时。
        </p>
        <fieldset className="scope-radio-group">
          <legend className="hint">标记</legend>
          <label className="agent-check">
            <input
              type="radio"
              name="skill-scope"
              checked={scope === "global"}
              onChange={() => setScope("global")}
            />
            <span>通用（长期）</span>
          </label>
          <label className="agent-check">
            <input
              type="radio"
              name="skill-scope"
              checked={scope === "project"}
              onChange={() => setScope("project")}
            />
            <span>项目专用</span>
          </label>
          <label className="agent-check">
            <input
              type="radio"
              name="skill-scope"
              checked={scope === "temp"}
              onChange={() => setScope("temp")}
            />
            <span>临时</span>
          </label>
        </fieldset>
        {scope === "project" ? (
          <label className="machines-field">
            项目名（可选）
            <input
              value={project}
              onChange={(event) => setProject(event.target.value)}
              placeholder="例如仓库短名"
            />
          </label>
        ) : null}
        {scope === "temp" ? (
          <label className="machines-field">
            到期日（可选，YYYY-MM-DD）
            <input
              value={expires}
              onChange={(event) => setExpires(event.target.value)}
              placeholder="2026-04-01"
            />
          </label>
        ) : null}
        {scope !== "global" ? (
          <label className="machines-field">
            备注（可选）
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="给自己看的说明"
            />
          </label>
        ) : null}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() =>
              onConfirm({
                scope,
                project: scope === "project" ? project : "",
                note: scope === "global" ? "" : note,
                expires: scope === "temp" ? expires : "",
              })
            }
          >
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </div>
    </div>
  );
}
