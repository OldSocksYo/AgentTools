import { useMemo } from "react";
import Markdown from "react-markdown";

export type SkillPreviewData = {
  origin: string;
  skillName: string;
  dirPath: string;
  markdown: string;
  truncated: boolean;
};

type Props = {
  preview: SkillPreviewData | null;
  loading: boolean;
  error: string | null;
};

type ParsedSkillMd = {
  title: string | null;
  description: string | null;
  meta: { key: string; value: string }[];
  body: string;
};

function parseSkillMarkdown(raw: string): ParsedSkillMd {
  const trimmed = raw.replace(/^\uFEFF/, "");
  if (!trimmed.startsWith("---")) {
    return { title: null, description: null, meta: [], body: trimmed.trim() };
  }
  const end = trimmed.indexOf("\n---", 3);
  if (end < 0) {
    return { title: null, description: null, meta: [], body: trimmed.trim() };
  }
  const front = trimmed.slice(3, end).trim();
  const body = trimmed.slice(end + 4).replace(/^\r?\n/, "");
  let title: string | null = null;
  let description: string | null = null;
  const meta: { key: string; value: string }[] = [];
  for (const line of front.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!match) {
      continue;
    }
    const key = match[1];
    const value = match[2].trim().replace(/^["']|["']$/g, "");
    if (!value) {
      continue;
    }
    if (key === "name" || key === "title") {
      title = value;
    } else if (key === "description") {
      description = value;
    } else {
      meta.push({ key, value });
    }
  }
  return { title, description, meta, body: body.trim() };
}

export default function SkillPreview({ preview, loading, error }: Props) {
  const parsed = useMemo(
    () => (preview ? parseSkillMarkdown(preview.markdown) : null),
    [preview],
  );

  if (loading) {
    return (
      <section className="skill-preview" aria-busy="true">
        <div className="skill-preview-shell">
          <p className="empty">读取 SKILL.md…</p>
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="skill-preview">
        <div className="skill-preview-shell">
          <p className="error">{error}</p>
        </div>
      </section>
    );
  }

  if (!preview || !parsed) {
    return null;
  }

  const originLabel = preview.origin === "slot" ? "本机槽位" : "技能库";

  return (
    <section className="skill-preview" aria-label="Skill 原文预览">
      <div className="skill-preview-toolbar">
        <h3 className="skills-subheading">原文预览</h3>
        <span className="skill-preview-origin" title={preview.dirPath}>
          {originLabel} · SKILL.md
          {preview.truncated ? " · 已截断" : ""}
        </span>
      </div>
      <div className="skill-preview-shell">
        {(parsed.title || parsed.description || parsed.meta.length > 0) && (
          <header className="skill-preview-meta">
            {parsed.title ? <p className="skill-preview-title">{parsed.title}</p> : null}
            {parsed.description ? (
              <p className="skill-preview-desc">{parsed.description}</p>
            ) : null}
            {parsed.meta.length > 0 ? (
              <dl className="skill-preview-kv">
                {parsed.meta.map((item) => (
                  <div key={item.key}>
                    <dt>{item.key}</dt>
                    <dd>{item.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </header>
        )}
        <div className="skill-preview-prose">
          {parsed.body ? (
            <Markdown>{parsed.body}</Markdown>
          ) : (
            <p className="empty">正文为空</p>
          )}
        </div>
      </div>
    </section>
  );
}
