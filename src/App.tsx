import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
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
  const [actionError, setActionError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [page, setPage] = useState<AppPage>("skills");
  const [showSyncSettings, setShowSyncSettings] = useState(false);
  const [syncStatus, setSyncStatus] = useState("不同步");
  const [syncMode, setSyncMode] = useState<SyncMode>("off");
  const [webdavUrl, setWebdavUrl] = useState("");
  const [gitRemoteUrl, setGitRemoteUrl] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [focusSearchNonce, setFocusSearchNonce] = useState(0);
  const reportError = useCallback((message: string | null) => {
    setActionError(message == null ? null : formatInvokeError(message));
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
        setSyncError(result.syncMessage ?? null);
      } catch (e) {
        if (!cancelled) {
          setActionError(formatInvokeError(e));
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
    try {
      const result = await invoke<ManualSyncResult>("sync_now");
      setSyncStatus(result.statusLabel);
      setSyncError(result.message ?? null);
    } catch (e) {
      setSyncError(formatInvokeError(e));
    } finally {
      setSyncing(false);
    }
  }

  const brand = opened?.windowTitle ?? "AgentTools";
  const errorBlock = (
    <>
      {syncError ? <p className="error">{syncError}</p> : null}
      {actionError ? <p className="error">{actionError}</p> : null}
    </>
  );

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

      <main
        className="skills-workspace"
        hidden={showSyncSettings || page !== "skills"}
      >
        {errorBlock}
        <SkillsPage onError={reportError} focusSearchNonce={focusSearchNonce} />
      </main>
      <main className="skills-workspace" hidden={showSyncSettings || page !== "mcp"}>
        {errorBlock}
        <McpPage onError={reportError} />
      </main>
      {showSyncSettings ? (
        <main className="sync-settings-workspace">
          {errorBlock}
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
