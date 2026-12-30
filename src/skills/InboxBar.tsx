import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SkillPage, StatusFilter } from "./types";

export type InboxItem = {
  id: string;
  label: string;
  count: number;
};

const ITEMS: { id: StatusFilter; label: string }[] = [
  { id: "notInstalled", label: "未安装" },
  { id: "modified", label: "有改动" },
  { id: "upgradable", label: "可升级" },
  { id: "localOnly", label: "未入库" },
];

function countNames(page: SkillPage | null, source: string): number {
  const names = new Set<string>();
  for (const agent of page?.agents ?? []) {
    for (const slot of agent.slots) {
      for (const group of slot.groups) {
        if (group.source !== source) {
          continue;
        }
        for (const skill of group.skills) {
          if (source === "localOnly" && skill.ignored) {
            continue;
          }
          names.add(skill.name);
        }
      }
    }
  }
  return names.size;
}

/** Unique skill names that still need a decision, across every registered Agent. */
export function skillInboxItems(page: SkillPage | null): InboxItem[] {
  return ITEMS.map((item) => ({ ...item, count: countNames(page, item.id) })).filter(
    (item) => item.count > 0,
  );
}

type Props = {
  items: InboxItem[];
  active: string;
  fillCount: number;
  busy: boolean;
  onPick: (id: string) => void;
  onFill?: () => void;
  onOpenInbox?: () => void;
  inboxOpen?: boolean;
  /** Only the visible page mounts the topbar bell (both pages stay mounted). */
  mounted?: boolean;
  fillLabel?: string;
};

function InboxGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6.2 9.2a5.8 5.8 0 0 1 11.6 0c0 3.6 1.4 5.4 2.2 6.8H4c.8-1.4 2.2-3.2 2.2-6.8Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M10 19.2a2 2 0 0 0 4 0"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M12 3.2v1.2"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function InboxBar(props: Props) {
  const mounted = props.mounted !== false;
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  const total = props.items.reduce((sum, item) => sum + item.count, 0);
  const hasWork = total > 0 || (props.fillCount > 0 && Boolean(props.onFill));

  useLayoutEffect(() => {
    if (!mounted) {
      setSlot(null);
      return;
    }
    setSlot(document.getElementById("topbar-inbox-slot"));
  }, [mounted]);

  useLayoutEffect(() => {
    if (!open || !rootRef.current) {
      setPos(null);
      return;
    }
    const rect = rootRef.current.getBoundingClientRect();
    setPos({
      top: rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right),
    });
  }, [open]);

  useEffect(() => {
    if (!open) {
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
        setOpen(false);
      }
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!mounted) {
      setOpen(false);
    }
  }, [mounted]);

  if (!mounted || !slot) {
    return null;
  }

  const badge = total > 99 ? "99+" : total > 0 ? String(total) : null;
  const fillLabel = props.fillLabel ?? `补齐这台电脑 ${props.fillCount}`;

  return createPortal(
    <div className="topbar-inbox" ref={rootRef}>
      <button
        type="button"
        className={
          open || props.inboxOpen
            ? "topbar-inbox-btn current"
            : hasWork
              ? "topbar-inbox-btn has-work"
              : "topbar-inbox-btn"
        }
        aria-label={total > 0 ? `本机待办 ${total} 项` : "本机待办"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={menuId}
        title={total > 0 ? `本机待办 · ${total}` : "本机待办"}
        onClick={() => setOpen((value) => !value)}
      >
        <InboxGlyph />
        {badge ? <span className="topbar-inbox-badge">{badge}</span> : null}
      </button>
      {open && pos
        ? createPortal(
            <div
              ref={menuRef}
              className="topbar-inbox-menu"
              role="dialog"
              id={menuId}
              aria-label="本机待办"
              style={{ top: pos.top, right: pos.right }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <div className="topbar-inbox-head">
                <strong>本机待办</strong>
                <span className="topbar-inbox-sub">
                  {hasWork ? "需要处理的安装与差异" : "当前没有待办"}
                </span>
              </div>
              {props.items.length > 0 ? (
                <ul className="topbar-inbox-list">
                  {props.items.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={
                          props.active === item.id || props.inboxOpen
                            ? "topbar-inbox-item current"
                            : "topbar-inbox-item"
                        }
                        onClick={() => {
                          setOpen(false);
                          props.onPick(item.id);
                        }}
                      >
                        <span>{item.label}</span>
                        <span className="topbar-inbox-count">{item.count}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="topbar-inbox-empty">本页没有待处理项。</p>
              )}
              <div className="topbar-inbox-actions">
                {props.onOpenInbox && props.items.length > 0 ? (
                  <button
                    type="button"
                    className="btn secondary compact"
                    aria-pressed={Boolean(props.inboxOpen)}
                    onClick={() => {
                      setOpen(false);
                      props.onOpenInbox?.();
                    }}
                  >
                    {props.inboxOpen ? "收起全部待办" : "查看全部待办"}
                  </button>
                ) : null}
                {props.fillCount > 0 && props.onFill ? (
                  <button
                    type="button"
                    className="btn primary compact"
                    disabled={props.busy}
                    onClick={() => {
                      setOpen(false);
                      props.onFill?.();
                    }}
                  >
                    {fillLabel}
                  </button>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>,
    slot,
  );
}
