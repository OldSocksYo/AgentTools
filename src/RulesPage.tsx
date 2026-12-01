import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import CodeMirror from "@uiw/react-codemirror";
import { markdown } from "@codemirror/lang-markdown";

type RuleSummary = {
  fileName: string;
  title: string;
  tags: string[];
};

type RuleDocument = RuleSummary & {
  body: string;
};

type Draft = {
  fileName: string | null;
  title: string;
  tags: string;
  body: string;
};

const emptyDraft = (): Draft => ({
  fileName: null,
  title: "",
  tags: "",
  body: "",
});

function splitTags(value: string): string[] {
  return value
    .split(/[,，]/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

export default function RulesPage({
  error,
  onError,
}: {
  error: string | null;
  onError: (message: string | null) => void;
}) {
  const [rules, setRules] = useState<RuleSummary[]>([]);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);
  const extensions = useMemo(() => [markdown()], []);

  const refresh = useCallback(
    async (nameQuery: string) => {
      const result = await invoke<RuleSummary[]>("search_rules", { query: nameQuery });
      setRules(result);
      onError(null);
      return result;
    },
    [onError],
  );

  useEffect(() => {
    let cancelled = false;
    const handle = window.setTimeout(() => {
      void (async () => {
        try {
          const result = await invoke<RuleSummary[]>("search_rules", { query });
          if (!cancelled) {
            setRules(result);
            onError(null);
          }
        } catch (e) {
          if (!cancelled) {
            onError(e instanceof Error ? e.message : String(e));
          }
        }
      })();
    }, query ? 150 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [query, onError]);

  async function openRule(fileName: string) {
    try {
      const doc = await invoke<RuleDocument>("read_rule", { fileName });
      setDraft({
        fileName: doc.fileName,
        title: doc.title,
        tags: doc.tags.join(", "),
        body: doc.body,
      });
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  async function save() {
    if (!draft || saving) {
      return;
    }
    setSaving(true);
    try {
      const saved = await invoke<RuleSummary>("save_rule", {
        draft: {
          fileName: draft.fileName,
          title: draft.title,
          tags: splitTags(draft.tags),
          body: draft.body,
        },
      });
      await refresh(query);
      setDraft({
        ...draft,
        fileName: saved.fileName,
        tags: saved.tags.join(", "),
      });
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function copyBody() {
    if (!draft?.fileName || copying) {
      return;
    }
    setCopying(true);
    try {
      await invoke<string>("copy_rule", { fileName: draft.fileName });
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setCopying(false);
    }
  }

  const canCopy = Boolean(draft?.fileName) && !copying;

  return (
    <main className="workspace">
      {error ? <p className="error">{error}</p> : null}
      <section className="list-pane">
        <div className="list-actions">
          <button type="button" className="new-prompt" onClick={() => setDraft(emptyDraft())}>
            新建
          </button>
          <button type="button" className="copy-body" disabled={!canCopy} onClick={() => void copyBody()}>
            复制正文
          </button>
        </div>
        <label className="name-filter">
          搜索
          <input
            value={query}
            placeholder="标题、标签或正文"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {rules.length === 0 ? (
          <p className="empty">还没有规则</p>
        ) : (
          <ul className="prompt-list">
            {rules.map((rule) => (
              <li key={rule.fileName}>
                <button
                  type="button"
                  className={draft?.fileName === rule.fileName ? "prompt-row selected" : "prompt-row"}
                  onClick={() => void openRule(rule.fileName)}
                >
                  <span className="prompt-title">{rule.title || rule.fileName}</span>
                  <span className="prompt-meta">
                    {rule.tags.length > 0 ? rule.tags.join(" ") : "无标签"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {draft ? (
        <form
          className="editor"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label>
            标题
            <input
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            />
          </label>
          <label>
            标签
            <input
              value={draft.tags}
              placeholder="用逗号分隔，只用于搜索"
              onChange={(event) => setDraft({ ...draft, tags: event.target.value })}
            />
          </label>
          <label className="body-label">
            正文
            <CodeMirror
              value={draft.body}
              height="280px"
              extensions={extensions}
              basicSetup
              onChange={(body) => setDraft({ ...draft, body })}
            />
          </label>
          <button type="submit" disabled={saving}>
            保存
          </button>
        </form>
      ) : null}
    </main>
  );
}
