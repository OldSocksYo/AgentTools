import { useEffect } from "react";

function keepsDrawer(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return Boolean(
    target.closest(
      ".skills-detail-column, .skill-flat-row, [role='dialog'], .modal-backdrop, .row-more-menu, .row-context-menu",
    ),
  );
}

/** Close the overlay drawer when the user clicks the list, backdrop, or other chrome. */
export default function useDrawerDismiss(enabled: boolean, onDismiss: () => void) {
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (keepsDrawer(event.target)) {
        return;
      }
      onDismiss();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [enabled, onDismiss]);
}
