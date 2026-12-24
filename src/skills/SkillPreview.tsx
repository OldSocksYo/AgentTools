import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { formatInvokeError } from "../formatError";
import type { SkillPreviewData } from "./types";

type Props = {
  preview: SkillPreviewData | null;
  loading: boolean;
  error: string | null;
  hideTitle?: string;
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

function MarkdownLink({
  href,
  children,
}: {
  href?: string;
  children?: ReactNode;
}) {
  async function onClick(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    if (!href || !/^https?:\/\//i.test(href)) {
      return;
    }
    try {
      await invoke("open_external_url", { url: href });
    } catch {
      // Ignore open failures; link must never navigate the webview.
    }
  }

  return (
    <a href={href} onClick={(event) => void onClick(event)}>
      {children}
    </a>
  );
}

export default function SkillPreview({ preview, loading, error, hideTitle }: Props) {
  const proseRef = useRef<HTMLDivElement | null>(null);
  const lastScrollTop = useRef(0);
  const [metaCollapsed, setMetaCollapsed] = useState(false);
  const [revealBusy, setRevealBusy] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);

  const parsed = useMemo(
    () => (preview ? parseSkillMarkdown(preview.markdown) : null),
    [preview],
  );

  useEffect(() => {
    setMetaCollapsed(false);
    setRevealError(null);
    lastScrollTop.current = 0;
    if (proseRef.current) {
      proseRef.current.scrollTop = 0;
    }
  }, [preview?.skillName, preview?.origin, preview?.markdown]);

  async function openDirectory() {
    if (!preview || revealBusy) {
      return;
    }
    setRevealBusy(true);
    setRevealError(null);
    try {
      await invoke("reveal_path", { path: preview.dirPath });
    } catch (e) {
      setRevealError(formatInvokeError(e));
    } finally {
      setRevealBusy(false);
    }
  }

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

  const originLabel = preview.origin === "slot" ? "这个 Agent" : "技能库";
  const previewTitle =
    parsed.title &&
    hideTitle &&
    parsed.title.trim().toLowerCase() === hideTitle.trim().toLowerCase()
      ? null
      : parsed.title;
  const hasMeta = Boolean(previewTitle || parsed.description || parsed.meta.length > 0);

  function onProseScroll() {
    const el = proseRef.current;
    if (!el || !hasMeta) {
      return;
    }
    const top = el.scrollTop;
    const delta = top - lastScrollTop.current;
    lastScrollTop.current = top;

    if (top <= 8) {
      setMetaCollapsed(false);
      return;
    }
    // Finger / wheel scrolling content upward (reading further) collapses meta.
    if (delta > 4 && top > 24) {
      setMetaCollapsed(true);
    } else if (delta < -8) {
      setMetaCollapsed(false);
    }
  }

  return (
    <section className="skill-preview" aria-label="Skill 原文预览">
      <div className="skill-preview-toolbar">
        <h3 className="skills-subheading">原文预览</h3>
        <div className="skill-preview-toolbar-right">
          <span className="skill-preview-origin" title={preview.dirPath}>
            {originLabel} · SKILL.md
            {preview.truncated ? " · 已截断" : ""}
          </span>
          <button
            type="button"
            className="btn ghost compact"
            disabled={revealBusy}
            title={preview.dirPath}
            onClick={() => void openDirectory()}
          >
            {revealBusy ? "打开中…" : "打开目录"}
          </button>
        </div>
      </div>
      {revealError ? <p className="error skill-preview-reveal-error">{revealError}</p> : null}
      <div className="skill-preview-shell">
        {hasMeta ? (
          <header
            className={
              metaCollapsed ? "skill-preview-meta is-collapsed" : "skill-preview-meta"
            }
            aria-hidden={metaCollapsed}
          >
            <div className="skill-preview-meta-inner">
              {previewTitle ? <p className="skill-preview-title">{previewTitle}</p> : null}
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
            </div>
          </header>
        ) : null}
        {metaCollapsed && hasMeta ? (
          <button
            type="button"
            className="skill-preview-meta-chip"
            onClick={() => {
              setMetaCollapsed(false);
              if (proseRef.current) {
                proseRef.current.scrollTop = 0;
              }
            }}
          >
            {previewTitle ?? preview.skillName} · 展开信息
          </button>
        ) : null}
        <div
          ref={proseRef}
          className="skill-preview-prose"
          onScroll={onProseScroll}
        >
          {parsed.body ? (
            <Markdown
              remarkPlugins={[remarkGfm]}
              components={{
                a: ({ href, children }) => (
                  <MarkdownLink href={href}>{children}</MarkdownLink>
                ),
              }}
            >
              {parsed.body}
            </Markdown>
          ) : (
            <p className="empty">正文为空</p>
          )}
        </div>
      </div>
    </section>
  );
}
