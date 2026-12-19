import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import AppStatus, { type StatusNotice, type StatusTone } from "./AppStatus";
import { formatInvokeError } from "./formatError";
import McpPage from "./McpPage";
import SkillsPage from "./SkillsPage";
import SyncSettings, { type LibraryPlaceInfo, type SyncMode } from "./SyncSettings";
import type { McpPage as McpPageData } from "./mcp/types";
import { globalSearchSkillWhere } from "./skills/rowKey";
import type { SkillPage } from "./skills/types";
import { resolveConflictRevealPath } from "./ui/conflictPath";
import useEscape from "./ui/useEscape";
import {
  applyThemePreference,
  readThemePreference,
  subscribeSystemTheme,
  writeThemePreference,
  type ThemePreference,
} from "./ui/theme";

type AppPage = "skills" | "mcp";

type OpenedApp = LibraryPlaceInfo & {
  windowTitle: string;
  page: string;
  machineName: string;
  syncStatus: string;
  syncMessage?: string | null;
};

type ManualSyncResult = {
  statusLabel: string;
  message?: string | null;
};

type GlobalHit = {
  page: AppPage;
  name: string;
  where: string;
  agentId?: string;
  slotPath?: string;
  clientId?: string;
};

export type PageFocusHit = GlobalHit;

const FIRST_RUN_KEY = "agenttools.firstRunTrayNote";

/** Git needs a non-empty origin. WebDAV also needs an address. Off stays local and has no button. */
function manualSyncVisible(mode: SyncMode, webdavUrl: string, gitRemoteUrl: string): boolean {
  if (mode === "git") {
    return gitRemoteUrl.trim().length > 0;
  }
  if (mode === "webdav") {
    return webdavUrl.trim().length > 0;
  }
  return false;
}

function syncStatusTone(label: string): "ok" | "warn" | "miss" | "neutral" {
  const text = label.trim();
  if (!text || text === "不同步") {
    return "neutral";
  }
  if (text.includes("对齐") || text.includes("已同步") || text === "同步完成") {
    return "ok";
  }
  if (text.includes("离线") || text.includes("冲突") || text.includes("失败")) {
    return "warn";
  }
  if (text.includes("同步中") || text.includes("拉取") || text.includes("推送")) {
    return "miss";
  }
  return "neutral";
}

function shortSlotPath(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length <= 2) {
    return path;
  }
  return `…/${parts.slice(-2).join("/")}`;
}

function SettingsGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M6.4 1.6h3.2l.35 1.55a4.8 4.8 0 0 1 1.35.78l1.52-.55 1.6 2.77-1.18 1.1c.08.36.12.73.12 1.1s-.04.74-.12 1.1l1.18 1.1-1.6 2.77-1.52-.55a4.8 4.8 0 0 1-1.35.78L9.6 14.4H6.4l-.35-1.55a4.8 4.8 0 0 1-1.35-.78l-1.52.55-1.6-2.77 1.18-1.1A4.9 4.9 0 0 1 2.64 8c0-.37.04-.74.12-1.1L1.58 5.8l1.6-2.77 1.52.55a4.8 4.8 0 0 1 1.35-.78L6.4 1.6Z"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2.1" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export default function App() {
  const [opened, setOpened] = useState<OpenedApp | null>(null);
  const [notices, setNotices] = useState<StatusNotice[]>([]);
  const noticeIdRef = useRef(0);
  const [progress, setProgress] = useState<string | null>(null);
  const [page, setPage] = useState<AppPage>("skills");
  const [showSyncSettings, setShowSyncSettings] = useState(false);
  const [syncStatus, setSyncStatus] = useState("不同步");
  const [syncMode, setSyncMode] = useState<SyncMode>("off");
  const [webdavUrl, setWebdavUrl] = useState("");
  const [gitRemoteUrl, setGitRemoteUrl] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [focusSearchNonce, setFocusSearchNonce] = useState(0);
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    readThemePreference(),
  );
  const [scanEpoch, setScanEpoch] = useState(0);
  const [watchCatalog, setWatchCatalog] = useState(false);
  const stampRef = useRef<string | null>(null);
  const [skillInboxCount, setSkillInboxCount] = useState(0);
  const [mcpInboxCount, setMcpInboxCount] = useState(0);
  const [conflictFiles, setConflictFiles] = useState<string[] | null>(null);
  const [globalQuery, setGlobalQuery] = useState("");
  const [globalHits, setGlobalHits] = useState<GlobalHit[] | null>(null);
  const [pageFocusHit, setPageFocusHit] = useState<PageFocusHit | null>(null);
  const [pageFocusNonce, setPageFocusNonce] = useState(0);
  const [firstRunNote, setFirstRunNote] = useState(false);

  const pushNotice = useCallback((message: string, tone: StatusTone) => {
    const id = ++noticeIdRef.current;
    const text = formatInvokeError(message);
    setNotices((prev) => [...prev, { id, text, tone }].slice(-3));
  }, []);

  const reportError = useCallback(
    (message: string | null, tone: StatusTone = "error") => {
      if (message == null) {
        setNotices((prev) => prev.filter((notice) => notice.tone === "warn"));
        return;
      }
      pushNotice(message, tone);
    },
    [pushNotice],
  );

  const reportProgress = useCallback((label: string | null) => {
    setProgress(label);
  }, []);

  const onSyncStatusChange = useCallback(
    (label: string, mode: SyncMode, url: string, remoteUrl?: string) => {
      setSyncStatus(label);
      setSyncMode(mode);
      setWebdavUrl(url);
      if (remoteUrl !== undefined) {
        setGitRemoteUrl(remoteUrl);
      }
      setOpened((prev) => (prev ? { ...prev, syncStatus: label } : prev));
    },
    [],
  );

  const openSettings = useCallback(() => {
    setGlobalHits(null);
    setGlobalQuery("");
    setShowSyncSettings(true);
  }, []);

  const closeGlobalSearch = useCallback(() => {
    setGlobalHits(null);
    setGlobalQuery("");
  }, []);

  useEscape(globalHits !== null && !showSyncSettings, closeGlobalSearch);

  useEffect(() => {
    applyThemePreference(themePreference);
    return subscribeSystemTheme(() => {
      if (themePreference === "system") {
        applyThemePreference("system");
      }
    });
  }, [themePreference]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey && event.key.toLowerCase() === "f")) {
        return;
      }
      if (showSyncSettings) {
        return;
      }
      event.preventDefault();
      setFocusSearchNonce((n) => n + 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSyncSettings]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [result, settings, remote] = await Promise.all([
          invoke<OpenedApp>("open_app"),
          invoke<{ mode: SyncMode; webdavUrl?: string }>("read_sync_settings"),
          invoke<string>("read_git_remote"),
        ]);
        if (cancelled) {
          return;
        }
        setOpened(result);
        setScanEpoch((n) => n + 1);
        try {
          stampRef.current = await invoke<string>("catalog_stamp");
        } catch {
          stampRef.current = null;
        }
        setWatchCatalog(true);
        setSyncStatus(result.syncStatus);
        setSyncMode(settings.mode);
        setWebdavUrl(settings.webdavUrl ?? "");
        setGitRemoteUrl(remote);
        setPage("skills");
        if (result.syncMessage) {
          const id = ++noticeIdRef.current;
          setNotices([
            {
              id,
              text: formatInvokeError(result.syncMessage),
              tone: "warn",
            },
          ]);
        }
        try {
          if (!window.localStorage.getItem(FIRST_RUN_KEY)) {
            setFirstRunNote(true);
          }
        } catch {
          setFirstRunNote(true);
        }
      } catch (e) {
        if (!cancelled) {
          const id = ++noticeIdRef.current;
          setNotices([{ id, text: formatInvokeError(e), tone: "error" }]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const noteStamp = useCallback(async () => {
    try {
      const stamp = await invoke<string>("catalog_stamp");
      if (stampRef.current === stamp) {
        return;
      }
      stampRef.current = stamp;
      setScanEpoch((n) => n + 1);
    } catch {
      // Profile or library may be mid-write. The next pass retries.
    }
  }, []);

  // Library files and agent/MCP registration change without a restart.
  useEffect(() => {
    if (!watchCatalog) {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(() => {
      if (!cancelled) {
        void noteStamp();
      }
    }, 2000);
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onFocusChanged(({ payload: focused }) => {
        if (focused && !cancelled) {
          void noteStamp();
        }
      })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      });
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      unlisten?.();
    };
  }, [noteStamp, watchCatalog]);

  // Hotkey / second-launch / tray: raise the window and focus the current page search.
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen("focus-skills", () => {
      if (cancelled) {
        return;
      }
      setShowSyncSettings(false);
      setFocusSearchNonce((n) => n + 1);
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

  // Idle sync from the shell timer (after library saves).
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen<{ statusLabel: string; message?: string | null }>(
      "sync-status",
      (event) => {
        if (cancelled) {
          return;
        }
        const { statusLabel, message } = event.payload;
        setSyncStatus(statusLabel);
        setOpened((prev) => (prev ? { ...prev, syncStatus: statusLabel } : prev));
        if (message) {
          pushNotice(message, "warn");
        }
      },
    ).then((fn) => {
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
  }, [pushNotice]);

  useEffect(() => {
    const pending = skillInboxCount + mcpInboxCount;
    void invoke("update_tray_status", {
      pending,
      syncStatus,
    }).catch(() => {
      // Tray may be unavailable in tests or before setup.
    });
  }, [mcpInboxCount, skillInboxCount, syncStatus]);

  useEffect(() => {
    if (!syncStatus.includes("冲突")) {
      setConflictFiles(null);
      return;
    }
    let cancelled = false;
    void invoke<string[]>("list_sync_conflicts")
      .then((files) => {
        if (!cancelled) {
          setConflictFiles(files);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setConflictFiles([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [syncStatus, scanEpoch]);

  async function syncNow() {
    if (syncing || !manualSyncVisible(syncMode, webdavUrl, gitRemoteUrl)) {
      return;
    }
    setSyncing(true);
    setProgress("正在同步…");
    try {
      const result = await invoke<ManualSyncResult>("sync_now");
      setSyncStatus(result.statusLabel);
      if (result.message) {
        pushNotice(result.message, "warn");
      }
    } catch (e) {
      pushNotice(formatInvokeError(e), "error");
    } finally {
      setSyncing(false);
      setProgress(null);
    }
  }

  async function runGlobalSearch(query: string) {
    const needle = query.trim();
    setGlobalQuery(query);
    if (!needle) {
      setGlobalHits(null);
      return;
    }
    try {
      const [skills, mcp] = await Promise.all([
        invoke<SkillPage>("scan_skills", { nameQuery: needle }),
        invoke<McpPageData>("scan_mcp", { nameQuery: needle }),
      ]);
      const hits: GlobalHit[] = [];
      for (const row of skills.librarySkills ?? []) {
        if (
          row.name.toLowerCase().includes(needle.toLowerCase()) ||
          (row.description ?? "").toLowerCase().includes(needle.toLowerCase())
        ) {
          hits.push({ page: "skills", name: row.name, where: "技能库" });
        }
      }
      for (const agent of skills.agents) {
        const nameSlotCount = new Map<string, number>();
        for (const slot of agent.slots) {
          const seen = new Set<string>();
          for (const group of slot.groups) {
            for (const skill of group.skills) {
              if (!seen.has(skill.name)) {
                seen.add(skill.name);
                nameSlotCount.set(skill.name, (nameSlotCount.get(skill.name) ?? 0) + 1);
              }
            }
          }
        }
        for (const slot of agent.slots) {
          for (const group of slot.groups) {
            for (const skill of group.skills) {
              if (
                skill.name.toLowerCase().includes(needle.toLowerCase()) ||
                (skill.description ?? "").toLowerCase().includes(needle.toLowerCase())
              ) {
                hits.push({
                  page: "skills",
                  name: skill.name,
                  where: globalSearchSkillWhere(
                    agent.displayName,
                    nameSlotCount.get(skill.name) ?? 1,
                    shortSlotPath(slot.path),
                  ),
                  agentId: agent.id,
                  slotPath: slot.path,
                });
              }
            }
          }
        }
      }
      for (const row of mcp.libraryServers) {
        if (row.name.toLowerCase().includes(needle.toLowerCase())) {
          hits.push({ page: "mcp", name: row.name, where: "MCP 库" });
        }
      }
      for (const client of mcp.clients) {
        for (const group of client.groups) {
          for (const server of group.servers) {
            if (server.name.toLowerCase().includes(needle.toLowerCase())) {
              hits.push({
                page: "mcp",
                name: server.name,
                where: client.displayName,
                clientId: client.id,
              });
            }
          }
        }
      }
      setGlobalHits(hits.slice(0, 40));
    } catch (e) {
      reportError(e instanceof Error ? e.message : String(e));
    }
  }

  const brand = opened?.windowTitle ?? "AgentTools";
  const syncTone = syncStatusTone(syncStatus);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">{brand}</div>
        <nav className="page-nav" aria-label="页面">
          <button
            type="button"
            className={page === "skills" ? "page-tab current" : "page-tab"}
            aria-current={page === "skills" ? "page" : undefined}
            onClick={() => {
              if (showSyncSettings) {
                void noteStamp();
              }
              setShowSyncSettings(false);
              closeGlobalSearch();
              setPage("skills");
            }}
          >
            Skill
          </button>
          <button
            type="button"
            className={page === "mcp" ? "page-tab current" : "page-tab"}
            aria-current={page === "mcp" ? "page" : undefined}
            onClick={() => {
              if (showSyncSettings) {
                void noteStamp();
              }
              setShowSyncSettings(false);
              closeGlobalSearch();
              setPage("mcp");
            }}
          >
            MCP
          </button>
        </nav>
        <label className="global-search">
          <span className="visually-hidden">全局搜索</span>
          <input
            value={globalQuery}
            placeholder="搜索库、Agent、客户端"
            onChange={(event) => void runGlobalSearch(event.target.value)}
          />
        </label>
        <div className="topbar-sync">
          {manualSyncVisible(syncMode, webdavUrl, gitRemoteUrl) && !syncing ? (
            <button
              type="button"
              className="btn secondary compact"
              onClick={() => void syncNow()}
            >
              同步
            </button>
          ) : null}
          <button
            type="button"
            className={`status-pill tone-${syncTone}${syncing ? " syncing" : ""}`}
            title={syncing ? "正在同步" : "同步状态 · 打开设置"}
            aria-label={syncing ? `同步中：${syncStatus}` : `同步状态：${syncStatus}，打开设置`}
            onClick={() => {
              if (showSyncSettings) {
                void noteStamp();
              } else {
                closeGlobalSearch();
              }
              setShowSyncSettings(true);
            }}
          >
            {syncing ? (
              <span className="status-pill-spinner" aria-hidden />
            ) : (
              <span className="status-dot" aria-hidden />
            )}
            {syncing ? "同步中" : syncStatus}
          </button>
          <button
            type="button"
            className={
              showSyncSettings ? "icon-btn current" : "icon-btn"
            }
            aria-label="设置"
            aria-pressed={showSyncSettings}
            title="设置"
            onClick={() => {
              if (showSyncSettings) {
                void noteStamp();
              } else {
                closeGlobalSearch();
              }
              setShowSyncSettings((open) => !open);
            }}
          >
            <SettingsGlyph />
          </button>
        </div>
      </header>

      {firstRunNote ? (
        <div className="first-run-note" role="status">
          <span>关闭窗口会隐藏到托盘，程序仍在运行。可从托盘再次打开。</span>
          <button
            type="button"
            className="btn secondary compact"
            onClick={() => {
              try {
                window.localStorage.setItem(FIRST_RUN_KEY, "1");
              } catch {
                // Ignore storage failures; the note can show again.
              }
              setFirstRunNote(false);
            }}
          >
            知道了
          </button>
        </div>
      ) : null}

      {conflictFiles ? (
        <div className="sync-conflict-bar" role="alert">
          <div>
            <strong>同步冲突</strong>
            <p>
              冲突指这台电脑和远端对同一份库文件各改过。有改动只表示技能库和本机槽位不一致，在工作台处理。
            </p>
            {conflictFiles.length === 0 ? (
              <p>还没有列出冲突文件。处理完后请再同步一次。</p>
            ) : (
              <ul>
                {conflictFiles.map((path) => (
                  <li key={path}>
                    <button
                      type="button"
                      className="btn ghost compact"
                      onClick={() =>
                        void invoke("reveal_path", {
                          path: resolveConflictRevealPath(
                            opened?.libraryPath ?? "",
                            path,
                          ),
                        }).catch((e) =>
                          reportError(e instanceof Error ? e.message : String(e)),
                        )
                      }
                    >
                      在资源管理器中显示
                    </button>
                    <span className="mono-path">{path}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            className="btn primary compact"
            disabled={syncing}
            onClick={() => void syncNow()}
          >
            处理完后重新同步
          </button>
        </div>
      ) : null}

      {globalHits ? (
        <div className="global-search-panel">
          <div className="cross-inbox-head">
            <h2>全局搜索</h2>
            <button
              type="button"
              className="btn secondary compact"
              onClick={closeGlobalSearch}
            >
              关闭
            </button>
          </div>
          {globalHits.length === 0 ? (
            <p className="empty">没有匹配的 skill 或 MCP。</p>
          ) : (
            <ul className="global-hit-list">
              {globalHits.map((hit, index) => (
                <li key={`${hit.page}-${hit.where}-${hit.name}-${index}`}>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => {
                      setShowSyncSettings(false);
                      setPage(hit.page);
                      setGlobalHits(null);
                      setPageFocusHit(hit);
                      setPageFocusNonce((n) => n + 1);
                    }}
                  >
                    {hit.name}
                    <span className="skill-desc">
                      {hit.page === "skills" ? "Skill" : "MCP"} · {hit.where}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <AppStatus
        progress={progress}
        notices={notices}
        onDismiss={(id) => setNotices((prev) => prev.filter((n) => n.id !== id))}
        onDismissAll={() => setNotices([])}
      />

      <main
        className="skills-workspace"
        hidden={showSyncSettings || page !== "skills" || globalHits !== null}
      >
        <SkillsPage
          onError={reportError}
          onProgress={reportProgress}
          focusSearchNonce={focusSearchNonce}
          scanEpoch={scanEpoch}
          machineName={opened?.machineName ?? ""}
          active={!showSyncSettings && page === "skills" && globalHits === null}
          libraryPath={opened?.libraryPath ?? ""}
          onOpenSettings={openSettings}
          onInboxCount={setSkillInboxCount}
          focusHit={page === "skills" ? pageFocusHit : null}
          focusHitNonce={pageFocusNonce}
        />
      </main>
      <main className="skills-workspace" hidden={showSyncSettings || page !== "mcp" || globalHits !== null}>
        <McpPage
          onError={reportError}
          onProgress={reportProgress}
          focusSearchNonce={focusSearchNonce}
          scanEpoch={scanEpoch}
          machineName={opened?.machineName ?? ""}
          active={!showSyncSettings && page === "mcp" && globalHits === null}
          libraryPath={opened?.libraryPath ?? ""}
          onOpenSettings={openSettings}
          onInboxCount={setMcpInboxCount}
          focusHit={page === "mcp" ? pageFocusHit : null}
          focusHitNonce={pageFocusNonce}
        />
      </main>
      {showSyncSettings ? (
        <main className="sync-settings-workspace">
          <SyncSettings
            libraryPath={opened?.libraryPath ?? ""}
            portableLibraryPath={opened?.portableLibraryPath ?? ""}
            machineName={opened?.machineName ?? ""}
            onMachineName={(name) => {
              setOpened((prev) => (prev ? { ...prev, machineName: name } : prev));
            }}
            onStatusChange={onSyncStatusChange}
            onLibraryChange={(place) => {
              setOpened((prev) => (prev ? { ...prev, ...place } : prev));
              stampRef.current = null;
              void noteStamp();
            }}
            onListsChanged={() => void noteStamp()}
            onError={reportError}
            onGitRemoteChange={setGitRemoteUrl}
            themePreference={themePreference}
            onThemePreference={(next) => {
              writeThemePreference(next);
              setThemePreference(next);
            }}
            onClose={() => {
              void noteStamp();
              setShowSyncSettings(false);
              setFocusSearchNonce((n) => n + 1);
            }}
          />
        </main>
      ) : null}
    </div>
  );
}
