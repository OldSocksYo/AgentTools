import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import CodeMirror from "@uiw/react-codemirror";
import { markdown } from "@codemirror/lang-markdown";
import RulesPage from "./RulesPage";
import SkillsPage from "./SkillsPage";
import SyncSettings, { type SyncMode } from "./SyncSettings";

type AppPage = "prompts" | "rules" | "skills";

type PromptSummary = {
  fileName: string;
  title: string;
  category: string;
  tags: string[];
  copyCount: number;
};

type PromptList = {
  categories: string[];
  prompts: PromptSummary[];
};

type OpenedApp = {
  windowTitle: string;
  page: string;
  machineName: string;
  libraryPath: string;
  prompts: PromptSummary[];
  syncStatus: string;
  syncMessage?: string | null;
};

type PromptDocument = PromptSummary & {
  body: string;
};

type Draft = {
  fileName: string | null;
  title: string;
  category: string;
  tags: string;
  body: string;
};

type ManualSyncResult = {
  statusLabel: string;
  message?: string | null;
};

/** Git is chosen in settings. WebDAV also needs an address. Off stays local and has no button. */
function manualSyncVisible(mode: SyncMode, webdavUrl: string): boolean {
  if (mode === "git") {
    return true;
  }
  if (mode === "webdav") {
    return webdavUrl.trim().length > 0;
  }
  return false;
}

const emptyDraft = (): Draft => ({
  fileName: null,
  title: "",
  category: "通用",
  tags: "",
  body: "",
});

function splitTags(value: string): string[] {
  return value
    .split(/[,，]/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

export default function App() {
  const [opened, setOpened] = useState<OpenedApp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState<AppPage>("prompts");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);
  const [converting, setConverting] = useState(false);
  const [showSyncSettings, setShowSyncSettings] = useState(false);
  const [syncStatus, setSyncStatus] = useState("不同步");
  const [syncMode, setSyncMode] = useState<SyncMode>("off");
  const [webdavUrl, setWebdavUrl] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [category, setCategory] = useState("全部");
  const [query, setQuery] = useState("");
  const [categories, setCategories] = useState<string[]>(["全部"]);
  const [prompts, setPrompts] = useState<PromptSummary[]>([]);
  const extensions = useMemo(() => [markdown()], []);
  const reportError = useCallback((message: string | null) => {
    setError(message);
  }, []);
  const onSyncStatusChange = useCallback((label: string, mode: SyncMode, url: string) => {
    setSyncStatus(label);
    setSyncMode(mode);
    setWebdavUrl(url);
    setOpened((prev) => (prev ? { ...prev, syncStatus: label } : prev));
  }, []);

  const applyPromptList = useCallback((listed: PromptList, selectedCategory: string) => {
    setCategories(listed.categories);
    setPrompts(listed.prompts);
    if (selectedCategory !== "全部" && !listed.categories.includes(selectedCategory)) {
      setCategory("全部");
    }
  }, []);

  const refreshList = useCallback(
    async (selectedCategory: string, searchQuery: string) => {
      const listed = await invoke<PromptList>("list_prompts", {
        category: selectedCategory,
        query: searchQuery,
      });
      applyPromptList(listed, selectedCategory);
      return listed;
    },
    [applyPromptList],
  );

  const refresh = useCallback(async () => {
    const result = await invoke<OpenedApp>("open_app");
    setOpened(result);
    setSyncStatus(result.syncStatus);
    await refreshList(category, query);
    setError(result.syncMessage ?? null);
    return result;
  }, [category, query, refreshList]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [result, settings] = await Promise.all([
          invoke<OpenedApp>("open_app"),
          invoke<{ mode: SyncMode; webdavUrl?: string }>("read_sync_settings"),
        ]);
        if (cancelled) {
          return;
        }
        setOpened(result);
        setSyncStatus(result.syncStatus);
        setSyncMode(settings.mode);
        setWebdavUrl(settings.webdavUrl ?? "");
        const listed = await invoke<PromptList>("list_prompts", {
          category: "全部",
          query: "",
        });
        if (!cancelled) {
          applyPromptList(listed, "全部");
          setError(result.syncMessage ?? null);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyPromptList]);

  // Hotkey / second-launch / tray open: shell focuses the window and asks for prompts.
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen("focus-prompts", () => {
      if (cancelled) {
        return;
      }
      setShowSyncSettings(false);
      setPage("prompts");
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!opened) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const listed = await invoke<PromptList>("list_prompts", {
          category,
          query,
        });
        if (!cancelled) {
          applyPromptList(listed, category);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [opened, category, query, applyPromptList]);

  async function syncNow() {
    if (syncing || !manualSyncVisible(syncMode, webdavUrl)) {
      return;
    }
    setSyncing(true);
    try {
      const result = await invoke<ManualSyncResult>("sync_now");
      setSyncStatus(result.statusLabel);
      await refreshList(category, query);
      setError(result.message ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSyncing(false);
    }
  }

  async function openPrompt(fileName: string) {
    try {
      const doc = await invoke<PromptDocument>("read_prompt", { fileName });
      setDraft({
        fileName: doc.fileName,
        title: doc.title,
        category: doc.category || "通用",
        tags: doc.tags.join(", "),
        body: doc.body,
      });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function save() {
    if (!draft || saving) {
      return;
    }
    setSaving(true);
    try {
      const saved = await invoke<PromptSummary>("save_prompt", {
        draft: {
          fileName: draft.fileName,
          title: draft.title,
          category: draft.category,
          tags: splitTags(draft.tags),
          body: draft.body,
        },
      });
      await refresh();
      setDraft({
        ...draft,
        fileName: saved.fileName,
        category: saved.category,
        tags: saved.tags.join(", "),
      });
      setError(null);
      // Idle sync ~30s after save; Off mode never contacts the network.
      window.setTimeout(() => {
        void invoke<string>("run_due_sync")
          .then((label) => {
            setSyncStatus(label);
            setOpened((prev) => (prev ? { ...prev, syncStatus: label } : prev));
          })
          .catch((e) => {
            setError(e instanceof Error ? e.message : String(e));
          });
      }, 30_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
      await invoke<string>("copy_prompt", { fileName: draft.fileName });
      await refresh();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCopying(false);
    }
  }

  async function convertToRule() {
    if (!draft?.fileName || converting) {
      return;
    }
    setConverting(true);
    try {
      await invoke("move_prompt_to_rule", { fileName: draft.fileName });
      await refresh();
      setDraft(null);
      setPage("rules");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setConverting(false);
    }
  }

  const brand = opened?.windowTitle ?? "AgentTools";
  const canCopy = Boolean(draft?.fileName) && !copying;
  const canConvert = Boolean(draft?.fileName) && !converting;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">{brand}</div>
        <nav className="page-nav" aria-label="页面">
          <button
            type="button"
            className={page === "prompts" ? "page-tab current" : "page-tab"}
            aria-current={page === "prompts" ? "page" : undefined}
            onClick={() => {
              setShowSyncSettings(false);
              setPage("prompts");
            }}
          >
            提示词
          </button>
          <button
            type="button"
            className={page === "rules" ? "page-tab current" : "page-tab"}
            aria-current={page === "rules" ? "page" : undefined}
            onClick={() => {
              setShowSyncSettings(false);
              setPage("rules");
            }}
          >
            规则
          </button>
          <button
            type="button"
            className={page === "skills" ? "page-tab current" : "page-tab"}
            aria-current={page === "skills" ? "page" : undefined}
            onClick={() => {
              setShowSyncSettings(false);
              setPage("skills");
            }}
          >
            Skill
          </button>
        </nav>
        <div className="topbar-sync">
          {manualSyncVisible(syncMode, webdavUrl) ? (
            <button
              type="button"
              className="sync-now"
              disabled={syncing}
              onClick={() => void syncNow()}
            >
              {syncing ? "同步中" : "同步"}
            </button>
          ) : null}
          <button
            type="button"
            className="sync-status"
            aria-label="同步状态"
            onClick={() => setShowSyncSettings(true)}
          >
            {syncStatus}
          </button>
        </div>
      </header>

      {showSyncSettings ? (
        <main className="sync-settings-workspace">
          {error ? <p className="error">{error}</p> : null}
          <SyncSettings
            onClose={() => setShowSyncSettings(false)}
            onStatusChange={onSyncStatusChange}
            onError={reportError}
          />
        </main>
      ) : page === "prompts" ? (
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
              <button
                type="button"
                className="copy-body"
                disabled={!canConvert}
                onClick={() => void convertToRule()}
              >
                收成规则
              </button>
            </div>
            <div className="category-chips" role="toolbar" aria-label="分类">
              {categories.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={category === name ? "category-chip current" : "category-chip"}
                  aria-pressed={category === name}
                  onClick={() => setCategory(name)}
                >
                  {name}
                </button>
              ))}
            </div>
            <label className="prompt-search">
              搜索
              <input
                value={query}
                placeholder="标题、分类、标签或正文"
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            {prompts.length === 0 ? (
              <p className="empty">还没有提示词</p>
            ) : (
              <ul
                className="prompt-list"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && canCopy) {
                    event.preventDefault();
                    void copyBody();
                  }
                }}
              >
                {prompts.map((prompt) => (
                  <li key={prompt.fileName}>
                    <button
                      type="button"
                      className={
                        draft?.fileName === prompt.fileName ? "prompt-row selected" : "prompt-row"
                      }
                      onClick={() => openPrompt(prompt.fileName)}
                    >
                      <span className="prompt-title">{prompt.title || prompt.fileName}</span>
                      <span className="prompt-meta">
                        {prompt.copyCount} 次
                        {prompt.category ? ` · ${prompt.category}` : ""}
                        {prompt.tags.length > 0 ? ` · ${prompt.tags.join(" ")}` : ""}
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
                分类
                <input
                  value={draft.category}
                  onChange={(event) => setDraft({ ...draft, category: event.target.value })}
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
      ) : page === "rules" ? (
        <RulesPage error={error} onError={reportError} />
      ) : (
        <main className="skills-workspace">
          {error ? <p className="error">{error}</p> : null}
          <SkillsPage onError={reportError} />
        </main>
      )}
    </div>
  );
}
