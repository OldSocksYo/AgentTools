import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type RowMenuItem = {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
};

type Props = {
  items: RowMenuItem[];
  disabled?: boolean;
  label?: string;
};

function MenuList({
  items,
  disabled,
  menuId,
  onPick,
}: {
  items: RowMenuItem[];
  disabled: boolean;
  menuId: string;
  onPick: () => void;
}) {
  return (
    <ul className="row-more-menu" role="menu" id={menuId}>
      {items.map((item) => (
        <li key={item.id} role="none">
          <button
            type="button"
            role="menuitem"
            className={item.danger ? "row-more-item danger" : "row-more-item"}
            disabled={disabled || item.disabled}
            onClick={(event) => {
              event.stopPropagation();
              onPick();
              item.onSelect();
            }}
          >
            {item.label}
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function RowMoreMenu({
  items,
  disabled = false,
  label = "更多操作",
}: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    function onPointerDown(event: PointerEvent) {
      const root = rootRef.current;
      if (!root || root.contains(event.target as Node)) {
        return;
      }
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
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

  if (items.length === 0) {
    return null;
  }

  return (
    <div className="row-more" ref={rootRef}>
      <button
        type="button"
        className="btn ghost compact row-more-trigger"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        disabled={disabled}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
        }}
      >
        ⋯
      </button>
      {open ? (
        <MenuList
          items={items}
          disabled={disabled}
          menuId={menuId}
          onPick={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

export function RowContextMenu({
  items,
  disabled = false,
  point,
  onClose,
}: {
  items: RowMenuItem[];
  disabled?: boolean;
  point: { x: number; y: number } | null;
  onClose: () => void;
}) {
  const menuId = useId();

  useEffect(() => {
    if (!point) {
      return;
    }
    function onPointerDown() {
      onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [point, onClose]);

  if (!point || items.length === 0) {
    return null;
  }

  return createPortal(
    <ul
      className="row-context-menu"
      role="menu"
      id={menuId}
      style={{ left: point.x, top: point.y }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {items.map((item) => (
        <li key={item.id} role="none">
          <button
            type="button"
            role="menuitem"
            className={item.danger ? "row-more-item danger" : "row-more-item"}
            disabled={disabled || item.disabled}
            onClick={(event) => {
              event.stopPropagation();
              onClose();
              item.onSelect();
            }}
          >
            {item.label}
          </button>
        </li>
      ))}
    </ul>,
    document.body,
  );
}
