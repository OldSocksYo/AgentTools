import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import AppStatus, { type StatusNotice, type StatusTone } from "./AppStatus";
import { formatInvokeError } from "./formatError";
import McpPage from "./McpPage";
import SkillsPage from "./SkillsPage";
import SyncSettings, { type LibraryPlaceInfo, type SyncMode } from "./SyncSettings";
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

  const pushNotice = useCallback((message: string, tone: StatusTone) => {
    const id = ++noticeIdRef.current;
    const text = formatInvokeError(message);
    setNotices((prev) => [...prev, { id, text, tone }].slice(-3));
  }, []);

  const reportError = useCallback(
    (message: string | null, tone: StatusTone = "error") => {
      if (message == null) {
        setNotices([]);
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

  // Hotkey / second-launch / tray open: shell focuses the window and asks for skills.
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen("focus-skills", () => {
      if (cancelled) {
        return;
      }
      setShowSyncSettings(false);
      setPage("skills");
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
      } else {
        setNotices([]);
      }
    } catch (e) {
      pushNotice(formatInvokeError(e), "error");
    } finally {
      setSyncing(false);
      setProgress(null);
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
              setPage("mcp");
            }}
          >
            MCP
          </button>
        </nav>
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
              }
              setShowSyncSettings((open) => !open);
            }}
          >
            <SettingsGlyph />
          </button>
        </div>
      </header>

      <AppStatus
        progress={progress}
        notices={notices}
        onDismiss={(id) => setNotices((prev) => prev.filter((n) => n.id !== id))}
        onDismissAll={() => setNotices([])}
      />

      <main
        className="skills-workspace"
        hidden={showSyncSettings || page !== "skills"}
      >
        <SkillsPage
          onError={reportError}
          onProgress={reportProgress}
          focusSearchNonce={focusSearchNonce}
          scanEpoch={scanEpoch}
          machineName={opened?.machineName ?? ""}
        />
      </main>
      <main className="skills-workspace" hidden={showSyncSettings || page !== "mcp"}>
        <McpPage
          onError={reportError}
          onProgress={reportProgress}
          focusSearchNonce={focusSearchNonce}
          scanEpoch={scanEpoch}
          machineName={opened?.machineName ?? ""}
        />
      </main>
      {showSyncSettings ? (
        <main className="sync-settings-workspace">
          <SyncSettings
            libraryPath={opened?.libraryPath ?? ""}
            portableLibraryPath={opened?.portableLibraryPath ?? ""}
            machineName={opened?.machineName ?? ""}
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
            }}
          />
        </main>
      ) : null}
    </div>
  );
}
