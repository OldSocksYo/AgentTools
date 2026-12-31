import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { THEME_OPTIONS, type ThemePreference } from "./theme";

export type SettingsTab = "machine" | "appearance" | "sync" | "agent";

type Props = {
  themePreference: ThemePreference;
  onThemePreference: (preference: ThemePreference) => void;
  syncStatus: string;
  syncTone?: "ok" | "warn" | "miss" | "neutral";
  syncing?: boolean;
  canManualSync?: boolean;
  onSyncNow?: () => void;
  onOpenSettings: (tab?: SettingsTab) => void;
};

type MenuView = "root" | "theme";

function SettingsGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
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

function CheckGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 8.5 6.5 11.5 12.5 4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6 3.5 10.5 8 6 12.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BackGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M10 3.5 5.5 8 10 12.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function AppSettingsMenu({
  themePreference,
  onThemePreference,
  syncStatus,
  syncTone = "neutral",
  syncing = false,
  canManualSync = false,
  onSyncNow,
  onOpenSettings,
}: Props) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<MenuView>("root");
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const settingsBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  const currentTheme =
    THEME_OPTIONS.find((item) => item.value === themePreference) ?? THEME_OPTIONS[0];

  useLayoutEffect(() => {
    if (!open || !settingsBtnRef.current) {
      setPos(null);
      return;
    }
    const rect = settingsBtnRef.current.getBoundingClientRect();
    const menuWidth = menuRef.current?.offsetWidth ?? 180;
    // Anchor at icon center; CSS translateX(-50%) keeps the menu centered on the gear.
    let left = rect.left + rect.width / 2;
    const half = menuWidth / 2;
    left = Math.max(8 + half, Math.min(left, window.innerWidth - 8 - half));
    const bottom = Math.max(8, window.innerHeight - rect.top + 6);
    setPos({ left, bottom });
  }, [open, view]);

  useEffect(() => {
    if (!open) {
      setView("root");
      return;
    }
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (view === "theme") {
          setView("root");
          return;
        }
        setOpen(false);
      }
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, view]);

  function close() {
    setOpen(false);
    setView("root");
  }

  return (
    <div className="sidebar-footer" ref={rootRef}>
      <button
        type="button"
        className={`status-pill tone-${syncTone}${syncing ? " syncing" : ""} sidebar-sync-pill`}
        title={syncing ? "正在同步" : "同步状态 · 打开同步设置"}
        aria-label={syncing ? `同步中：${syncStatus}` : `同步状态：${syncStatus}，打开同步设置`}
        onClick={() => {
          close();
          onOpenSettings("sync");
        }}
      >
        {syncing ? (
          <span className="status-pill-spinner" aria-hidden />
        ) : (
          <span className="status-dot" aria-hidden />
        )}
        <span className="sidebar-sync-label">{syncing ? "同步中" : syncStatus}</span>
      </button>
      <button
        ref={settingsBtnRef}
        type="button"
        className={open ? "sidebar-settings-btn current" : "sidebar-settings-btn"}
        aria-label="设置"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        title="设置"
        onClick={() =>
          setOpen((value) => {
            if (value) {
              setView("root");
            }
            return !value;
          })
        }
      >
        <SettingsGlyph />
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className="sidebar-settings-menu"
              role="menu"
              id={menuId}
              style={{
                left: pos?.left ?? 0,
                bottom: pos?.bottom ?? 8,
                transform: "translateX(-50%)",
                visibility: pos ? "visible" : "hidden",
              }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <div className="sidebar-settings-menu-body">
              {view === "root" ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="sidebar-settings-item"
                    onClick={() => setView("theme")}
                  >
                    <span className="sidebar-settings-item-label">主题</span>
                    <span className="sidebar-settings-detail">{currentTheme.label}</span>
                    <span className="sidebar-settings-chevron" aria-hidden>
                      <ChevronGlyph />
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="sidebar-settings-item"
                    onClick={() => {
                      close();
                      onOpenSettings("machine");
                    }}
                  >
                    <span className="sidebar-settings-item-label">更多设置</span>
                    <span className="sidebar-settings-chevron" aria-hidden>
                      <ChevronGlyph />
                    </span>
                  </button>
                  {canManualSync && onSyncNow ? (
                    <>
                      <div className="sidebar-settings-sep" role="separator" />
                      <button
                        type="button"
                        role="menuitem"
                        className="sidebar-settings-item"
                        disabled={syncing}
                        onClick={() => {
                          close();
                          onSyncNow();
                        }}
                      >
                        <span className="sidebar-settings-item-label">立即同步</span>
                      </button>
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="sidebar-settings-item sidebar-settings-back"
                    onClick={() => setView("root")}
                  >
                    <span className="sidebar-settings-chevron" aria-hidden>
                      <BackGlyph />
                    </span>
                    <span className="sidebar-settings-item-label">主题</span>
                  </button>
                  <div className="sidebar-settings-sep" role="separator" />
                  {THEME_OPTIONS.map((option) => {
                    const selected = themePreference === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        className={
                          selected
                            ? "sidebar-settings-item selected"
                            : "sidebar-settings-item"
                        }
                        onClick={() => {
                          onThemePreference(option.value);
                        }}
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
                        <span className="sidebar-settings-item-copy">
                          <span className="sidebar-settings-item-label">
                            {option.label}
                          </span>
                          <span className="sidebar-settings-item-hint">{option.hint}</span>
                        </span>
                        {selected ? <CheckGlyph /> : null}
                      </button>
                    );
                  })}
                </>
              )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
