import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import AppStatus, { type StatusNotice, type StatusTone } from "./AppStatus";
import { formatInvokeError } from "./formatError";
import McpPage from "./McpPage";
import SkillsPage from "./SkillsPage";
import SyncSettings, { type SyncMode } from "./SyncSettings";

type AppPage = "skills" | "mcp";

type OpenedApp = {
  windowTitle: string;
  page: string;
  machineName: string;
  libraryPath: string;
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
              setShowSyncSettings(false);
              setPage("mcp");
            }}
          >
            MCP
          </button>
        </nav>
        <div className="topbar-sync">
          {manualSyncVisible(syncMode, webdavUrl, gitRemoteUrl) ? (
            <button
              type="button"
              className="sync-now"
              disabled={syncing}
              onClick={() => void syncNow()}
            >
              {syncing ? "同步中" : "同步"}
            </button>
          ) : null}
          <span className="sync-status-label" title="同步状态">
            {syncStatus}
          </span>
          <button
            type="button"
            className={showSyncSettings ? "sync-status current" : "sync-status"}
            aria-label="设置"
            aria-pressed={showSyncSettings}
            onClick={() => setShowSyncSettings((open) => !open)}
          >
            设置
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
        />
      </main>
      <main className="skills-workspace" hidden={showSyncSettings || page !== "mcp"}>
        <McpPage onError={reportError} onProgress={reportProgress} />
      </main>
      {showSyncSettings ? (
        <main className="sync-settings-workspace">
          <SyncSettings
            libraryPath={opened?.libraryPath ?? ""}
            machineName={opened?.machineName ?? ""}
            onStatusChange={onSyncStatusChange}
            onError={reportError}
            onGitRemoteChange={setGitRemoteUrl}
          />
        </main>
      ) : null}
    </div>
  );
}
