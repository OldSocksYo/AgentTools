import { useEffect } from "react";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

/** Arrow keys move the list selection; Enter opens the inspector; Ctrl+A checks visible rows. */
export default function useListKeys({
  enabled,
  names,
  selectedName,
  onSelect,
  onOpen,
  onSelectAll,
}: {
  enabled: boolean;
  names: string[];
  selectedName: string | null;
  onSelect: (name: string) => void;
  onOpen: (name: string) => void;
  onSelectAll?: () => void;
}) {
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === "a" && onSelectAll) {
        if (isTypingTarget(event.target)) {
          return;
        }
        event.preventDefault();
        onSelectAll();
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Enter") {
        return;
      }
      if (isTypingTarget(event.target) && event.key !== "Enter") {
        return;
      }
      const liveNames =
        names.length > 0
          ? names
          : Array.from(
              document.querySelectorAll<HTMLElement>(
                ".skills-workspace:not([hidden]) [data-row-name]",
              ),
            ).map((el) => el.dataset.rowName ?? "");
      if (liveNames.length === 0) {
        return;
      }
      const index = selectedName ? liveNames.indexOf(selectedName) : -1;
      if (event.key === "Enter") {
        if (isTypingTarget(event.target)) {
          return;
        }
        const name = index >= 0 ? liveNames[index] : liveNames[0];
        if (name) {
          event.preventDefault();
          onOpen(name);
        }
        return;
      }
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const nextIndex =
        index < 0
          ? event.key === "ArrowDown"
            ? 0
            : liveNames.length - 1
          : Math.min(liveNames.length - 1, Math.max(0, index + delta));
      const next = liveNames[nextIndex];
      if (next) {
        onSelect(next);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, names, onOpen, onSelect, onSelectAll, selectedName]);
}
