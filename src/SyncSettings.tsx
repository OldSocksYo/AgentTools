import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { pickDirectory } from "./pickPath";
import AgentRegister from "./skills/AgentRegister";
import type { SkillPage } from "./skills/types";
import { THEME_OPTIONS, type ThemePreference } from "./ui/theme";
import useEscape from "./ui/useEscape";

export type SyncMode = "off" | "git" | "webdav";

export type LibraryPlaceInfo = {
  libraryPath: string;
  librarySkillCount: number;
  portableLibraryPath: string;
};
type WebDavTier = "free" | "paid";

type SyncSettingsView = {
  mode: SyncMode;
  statusLabel: string;
  webdavUrl?: string;
  webdavUsername?: string;
  webdavTier?: WebDavTier;
  webdavPassword?: string;
};

type Props = {
  libraryPath: string;
  portableLibraryPath: string;
  machineName: string;
  onMachineName?: (name: string) => void;
  onLibraryChange: (place: LibraryPlaceInfo) => void;
  onListsChanged: () => void;
  onStatusChange: (
    statusLabel: string,
    mode: SyncMode,
    webdavUrl: string,
    gitRemoteUrl?: string,
  ) => void;
  onError: (message: string | null) => void;
  onGitRemoteChange: (url: string) => void;
  themePreference: ThemePreference;
  onThemePreference: (preference: ThemePreference) => void;
  onClose: () => void;
  initialTab?: "machine" | "appearance" | "sync" | "agent";
};

type SettingsTabId = "machine" | "appearance" | "sync" | "agent";

const SETTINGS_NAV: { id: SettingsTabId; label: string }[] = [
  { id: "machine", label: "本机" },
  { id: "appearance", label: "外观" },
  { id: "sync", label: "同步" },
  { id: "agent", label: "Agent" },
];

/** Turn a keydown into a stable accelerator string (e.g. Ctrl+Shift+P). */
function acceleratorFromKeydown(event: KeyboardEvent<HTMLElement>): string | null {
  if (["Control", "Alt", "Shift", "Meta"].includes(event.key)) {
    return null;
  }
  const parts: string[] = [];
  if (event.ctrlKey) {
    parts.push("Ctrl");
  }
  if (event.altKey) {
    parts.push("Alt");
  }
  if (event.shiftKey) {
    parts.push("Shift");
  }
  if (event.metaKey) {
    parts.push("Super");
  }
  // Global grab without a modifier is too aggressive; require at least one.
  if (parts.length === 0) {
    return null;
  }
  const key = codeToAcceleratorKey(event.code);
  if (!key) {
    return null;
  }
  parts.push(key);
  return parts.join("+");
}

function codeToAcceleratorKey(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) {
    return code.slice(3);
  }
  if (/^Digit[0-9]$/.test(code)) {
    return code.slice(5);
  }
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) {
    return code;
  }
  const named: Record<string, string> = {
    Space: "Space",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    Semicolon: ";",
    Quote: "'",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Backquote: "`",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Enter: "Enter",
    Escape: "Escape",
    Tab: "Tab",
    Backspace: "Backspace",
    Delete: "Delete",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
  };
  return named[code] ?? null;
}

function pathsEqual(a: string, b: string): boolean {
  const norm = (value: string) => value.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

const OPTIONS: { mode: SyncMode; title: string; description: string }[] = [
  {
    mode: "off",
    title: "不同步",
    description: "库只留在本机。",
  },
  {
    mode: "git",
    title: "Git",
    description: "用本机 Git 同步库目录（须是独立仓库）。",
  },
  {
    mode: "webdav",
    title: "WebDAV",
    description: "按文件同步；地址与账号在下方配置。",
  },
];

export default function SyncSettings({
  libraryPath,
  portableLibraryPath,
  machineName,
  onMachineName,
  onLibraryChange,
  onListsChanged,
  onStatusChange,
  onError,
  onGitRemoteChange,
  themePreference,
  onThemePreference,
  onClose,
  initialTab = "machine",
}: Props) {
  const [mode, setMode] = useState<SyncMode>("off");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [webdavUrl, setWebdavUrl] = useState("");
  const [webdavUsername, setWebdavUsername] = useState("");
  const [webdavTier, setWebdavTier] = useState<WebDavTier>("free");
  const [webdavPassword, setWebdavPassword] = useState("");
  const [webdavSaving, setWebdavSaving] = useState(false);
  const [gitRemoteUrl, setGitRemoteUrl] = useState("");
  const [gitRemoteDraft, setGitRemoteDraft] = useState("");
  const [gitRemoteSaving, setGitRemoteSaving] = useState(false);
  const [pathSaving, setPathSaving] = useState(false);
  const [hotkey, setHotkey] = useState("");
  const [recording, setRecording] = useState(false);
  const [hotkeySaving, setHotkeySaving] = useState(false);
  const [skillPage, setSkillPage] = useState<SkillPage | null>(null);
  const [tab, setTab] = useState<SettingsTabId>(initialTab);
  const [machineDraft, setMachineDraft] = useState(machineName);
  const [machineSaving, setMachineSaving] = useState(false);
  const recordRef = useRef<HTMLButtonElement>(null);
  useEscape(!recording, onClose);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setMachineDraft(machineName);
  }, [machineName]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [view, savedHotkey, scanned, remote] = await Promise.all([
          invoke<SyncSettingsView>("read_sync_settings"),
          invoke<string>("read_hotkey"),
          invoke<SkillPage>("scan_skills", { nameQuery: "" }),
          invoke<string>("read_git_remote"),
        ]);
        if (!cancelled) {
          setMode(view.mode);
          setWebdavUrl(view.webdavUrl ?? "");
          setWebdavUsername(view.webdavUsername ?? "");
          setWebdavTier(view.webdavTier ?? "free");
          // Password is never echoed from the backend.
          setWebdavPassword("");
          setGitRemoteUrl(remote);
          setGitRemoteDraft(remote);
          setHotkey(savedHotkey);
          setSkillPage(scanned);
          onStatusChange(view.statusLabel, view.mode, view.webdavUrl ?? "", remote);
          onGitRemoteChange(remote);
          onError(null);
          setLoading(false);
        }
      } catch (e) {
        if (!cancelled) {
          onError(e instanceof Error ? e.message : String(e));
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onError, onGitRemoteChange, onStatusChange]);

  async function changeLibrary(nextPath: string) {
    const path = nextPath.trim();
    if (pathSaving || !path || pathsEqual(path, libraryPath)) {
      return;
    }
    setPathSaving(true);
    try {
      const place = await invoke<LibraryPlaceInfo>("set_library_path", { path });
      onLibraryChange(place);
      const remote = await invoke<string>("read_git_remote");
      setGitRemoteUrl(remote);
      setGitRemoteDraft(remote);
      onGitRemoteChange(remote);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setPathSaving(false);
    }
  }

  async function selectMode(next: SyncMode) {
    if (saving || next === mode) {
      return;
    }
    setSaving(true);
    try {
      const view = await invoke<SyncSettingsView>("set_sync_mode", { mode: next });
      setMode(view.mode);
      setWebdavUrl(view.webdavUrl ?? webdavUrl);
      setWebdavUsername(view.webdavUsername ?? webdavUsername);
      setWebdavTier(view.webdavTier ?? webdavTier);
      setWebdavPassword("");
      onStatusChange(
        view.statusLabel,
        view.mode,
        view.webdavUrl ?? webdavUrl,
        gitRemoteUrl,
      );
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function saveWebdav(event: FormEvent) {
    event.preventDefault();
    if (webdavSaving) {
      return;
    }
    setWebdavSaving(true);
    try {
      const view = await invoke<SyncSettingsView>("save_webdav_settings", {
        input: {
          url: webdavUrl.trim(),
          username: webdavUsername.trim(),
          tier: webdavTier,
          password: webdavPassword,
        },
      });
      setMode(view.mode);
      setWebdavUrl(view.webdavUrl ?? "");
      setWebdavUsername(view.webdavUsername ?? "");
      setWebdavTier(view.webdavTier ?? "free");
      setWebdavPassword("");
      onStatusChange(view.statusLabel, view.mode, view.webdavUrl ?? "", gitRemoteUrl);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setWebdavSaving(false);
    }
  }

  async function saveGitRemote(event: FormEvent) {
    event.preventDefault();
    if (gitRemoteSaving) {
      return;
    }
    setGitRemoteSaving(true);
    try {
      const url = gitRemoteDraft.trim();
      await invoke("set_git_remote", { url });
      setGitRemoteUrl(url);
      setGitRemoteDraft(url);
      onGitRemoteChange(url);
      const view = await invoke<SyncSettingsView>("read_sync_settings");
      setMode(view.mode);
      onStatusChange(view.statusLabel, view.mode, view.webdavUrl ?? webdavUrl, url);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setGitRemoteSaving(false);
    }
  }

  async function saveMachineName(event: FormEvent) {
    event.preventDefault();
    const next = machineDraft.trim();
    if (machineSaving || !next || next === machineName) {
      return;
    }
    setMachineSaving(true);
    try {
      const saved = await invoke<string>("set_machine_name", { machineName: next });
      setMachineDraft(saved);
      onMachineName?.(saved);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setMachineSaving(false);
    }
  }

  async function clearHotkey() {
    if (hotkeySaving || !hotkey) {
      return;
    }
    setHotkeySaving(true);
    try {
      const saved = await invoke<string>("set_hotkey", { hotkey: "" });
      setHotkey(saved);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setHotkeySaving(false);
    }
  }

  async function saveRecordedHotkey(combo: string) {
    if (hotkeySaving) {
      return;
    }
    setHotkeySaving(true);
    setRecording(false);
    try {
      const saved = await invoke<string>("set_hotkey", { hotkey: combo });
      setHotkey(saved);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setHotkeySaving(false);
    }
  }

  function onHotkeyKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!recording || hotkeySaving) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.code === "Escape") {
      setRecording(false);
      return;
    }
    const combo = acceleratorFromKeydown(event);
    if (!combo) {
      return;
    }
    void saveRecordedHotkey(combo);
  }

  const navTitle = SETTINGS_NAV.find((item) => item.id === tab)?.label ?? "设置";

  return (
    <section className="settings-shell" aria-label="设置">
      <aside className="settings-rail">
        <h2 className="settings-rail-title">设置</h2>
        {loading ? (
          <p className="empty side-empty">读取中…</p>
        ) : (
          <nav className="settings-rail-nav" aria-label="设置分类">
            {SETTINGS_NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                className={tab === item.id ? "settings-rail-item selected" : "settings-rail-item"}
                aria-current={tab === item.id ? "page" : undefined}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
      </aside>
      <div className="settings-main">
        <div className="settings-main-head">
          <h3 className="settings-main-title">{navTitle}</h3>
          <button type="button" className="btn secondary" onClick={onClose}>
            返回工作台
          </button>
        </div>
        <div className="settings-main-body">
        {loading ? (
          <p className="empty">读取中…</p>
        ) : (
            <div className="settings-stack">
              {tab === "machine" ? (
                <>
                  <section className="settings-card">
                    <h4 className="settings-section-title">本机信息</h4>
                    <form
                      className="settings-row"
                      onSubmit={(event) => void saveMachineName(event)}
                    >
                      <div className="settings-row-label">机器名</div>
                      <div className="settings-row-control library-path-actions">
                        <input
                          value={machineDraft}
                          onChange={(event) => setMachineDraft(event.target.value)}
                          aria-label="机器名"
                        />
                        <button type="submit" className="btn primary" disabled={machineSaving}>
                          {machineSaving ? "保存中…" : "保存机器名"}
                        </button>
                      </div>
                    </form>
                    <div className="settings-row settings-row-path">
                      <div className="settings-row-label">库路径</div>
                      <div className="settings-row-control library-path-actions">
                        <div className="settings-path" title={libraryPath}>
                          {libraryPath || "—"}
                        </div>
                        <button
                          type="button"
                          className="btn secondary"
                          disabled={pathSaving}
                          onClick={() =>
                            void pickDirectory("选择库文件夹").then((path) => {
                              if (path) {
                                void changeLibrary(path);
                              }
                            })
                          }
                        >
                          选择文件夹
                        </button>
                        <button
                          type="button"
                          className="btn ghost"
                          disabled={
                            pathSaving ||
                            !portableLibraryPath ||
                            pathsEqual(portableLibraryPath, libraryPath)
                          }
                          onClick={() => void changeLibrary(portableLibraryPath)}
                        >
                          恢复为程序旁边的 data
                        </button>
                      </div>
                    </div>
                  </section>
                  <section className="settings-card">
                    <h4 className="settings-section-title">全局快捷键</h4>
                    <div className="settings-row">
                      <div>
                        <div className="settings-row-label">当前快捷键</div>
                        <p className="hotkey-current" aria-live="polite">
                          {hotkey || "未设置"}
                        </p>
                      </div>
                      <div className="settings-row-control">
                        <button
                          ref={recordRef}
                          type="button"
                          className={
                            recording ? "hotkey-record-button recording" : "hotkey-record-button"
                          }
                          disabled={hotkeySaving}
                          onClick={() => {
                            setRecording(true);
                            recordRef.current?.focus();
                          }}
                          onKeyDown={onHotkeyKeyDown}
                        >
                          {hotkeySaving ? "保存中…" : recording ? "按下组合键…" : "录制快捷键"}
                        </button>
                        <button
                          type="button"
                          className="btn ghost"
                          disabled={hotkeySaving || !hotkey}
                          onClick={() => void clearHotkey()}
                        >
                          清除快捷键
                        </button>
                      </div>
                    </div>
                  </section>
                </>
              ) : null}

              {tab === "appearance" ? (
                <section className="settings-card">
                  <h4 className="settings-section-title">主题</h4>
                  <p className="sync-settings-lead">
                    一次只选一套主题；氛围款会整页切换，不能和浅色/深色叠加。
                  </p>
                  <div className="theme-list" role="radiogroup" aria-label="主题">
                    {THEME_OPTIONS.map((option) => {
                      const selected = themePreference === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className={
                            selected ? "theme-list-item selected" : "theme-list-item"
                          }
                          onClick={() => onThemePreference(option.value)}
                        >
                          <span
                            className="theme-swatch"
                            style={
                              {
                                "--swatch-a": option.swatch.a,
                                "--swatch-b": option.swatch.b,
                              } as CSSProperties
                            }
                            aria-hidden
                          />
                          <span className="theme-picker-copy">
                            <span className="theme-picker-label">{option.label}</span>
                            <span className="theme-picker-hint">{option.hint}</span>
                          </span>
                          {selected ? (
                            <span className="theme-list-check" aria-hidden>
                              ✓
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {tab === "sync" ? (
                <section className="settings-card">
                  <h4 className="settings-section-title">同步方式</h4>
                  <fieldset
                    className="sync-mode-list"
                    disabled={saving || webdavSaving || gitRemoteSaving}
                  >
                    <legend className="visually-hidden">同步方式</legend>
                    {OPTIONS.map((option) => {
                      const selected = mode === option.mode;
                      return (
                        <div key={option.mode} className="sync-mode-option">
                          <label
                            className={
                              selected ? "sync-mode-label selected" : "sync-mode-label"
                            }
                          >
                            <input
                              type="radio"
                              name="sync-mode"
                              value={option.mode}
                              checked={selected}
                              onChange={() => void selectMode(option.mode)}
                            />
                            <span className="sync-mode-copy">
                              <span className="sync-mode-title">{option.title}</span>
                              <span className="sync-mode-description">
                                {option.description}
                              </span>
                            </span>
                          </label>
                        </div>
                      );
                    })}
                  </fieldset>
                  {mode === "git" ? (
                    <form className="webdav-settings" onSubmit={(e) => void saveGitRemote(e)}>
                      <label className="webdav-field">
                        <span>远端 URL（origin）</span>
                        <input
                          type="url"
                          value={gitRemoteDraft}
                          onChange={(e) => setGitRemoteDraft(e.target.value)}
                          placeholder="https://… 或 git@…"
                          autoComplete="off"
                        />
                      </label>
                      <button type="submit" className="webdav-save" disabled={gitRemoteSaving}>
                        {gitRemoteSaving ? "保存中…" : "保存远端"}
                      </button>
                    </form>
                  ) : null}
                  {mode === "webdav" ? (
                    <form className="webdav-settings" onSubmit={(e) => void saveWebdav(e)}>
                      <p className="webdav-warning">
                        库目录不要放在网盘客户端同步文件夹里。
                      </p>
                      <label className="webdav-field">
                        <span>地址</span>
                        <input
                          type="url"
                          value={webdavUrl}
                          onChange={(e) => setWebdavUrl(e.target.value)}
                          placeholder="https://dav.jianguoyun.com/dav/"
                          autoComplete="off"
                          required
                        />
                      </label>
                      <label className="webdav-field">
                        <span>账号</span>
                        <input
                          type="text"
                          value={webdavUsername}
                          onChange={(e) => setWebdavUsername(e.target.value)}
                          autoComplete="username"
                          required
                        />
                      </label>
                      <label className="webdav-field">
                        <span>密码</span>
                        <input
                          type="password"
                          value={webdavPassword}
                          onChange={(e) => setWebdavPassword(e.target.value)}
                          placeholder="留空则不修改已保存的密码"
                          autoComplete="new-password"
                        />
                      </label>
                      <fieldset className="webdav-tier">
                        <legend>档位</legend>
                        <label>
                          <input
                            type="radio"
                            name="webdav-tier"
                            checked={webdavTier === "free"}
                            onChange={() => setWebdavTier("free")}
                          />
                          免费（600 次 / 30 分钟）
                        </label>
                        <label>
                          <input
                            type="radio"
                            name="webdav-tier"
                            checked={webdavTier === "paid"}
                            onChange={() => setWebdavTier("paid")}
                          />
                          付费（1500 次 / 30 分钟）
                        </label>
                      </fieldset>
                      <button type="submit" className="webdav-save" disabled={webdavSaving}>
                        {webdavSaving ? "保存中…" : "保存 WebDAV 设置"}
                      </button>
                    </form>
                  ) : null}
                </section>
              ) : null}

              {tab === "agent" ? (
                <section className="settings-card settings-card-flush">
                  <AgentRegister
                    page={skillPage}
                    onRegistered={(result) => {
                      setSkillPage(result);
                      onListsChanged();
                    }}
                    onError={onError}
                  />
                </section>
              ) : null}
            </div>
        )}
        </div>
      </div>
    </section>
  );
}
