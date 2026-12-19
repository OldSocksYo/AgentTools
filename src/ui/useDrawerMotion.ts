import { useCallback, useEffect, useRef, useState } from "react";

export const DRAWER_MOTION_MS = 360;

export function drawerMotionMs(reducedMotion: boolean): number {
  return reducedMotion ? 0 : DRAWER_MOTION_MS;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Slide the inspector in, and keep it mounted until the close motion finishes. */
export default function useDrawerMotion(open: boolean, onClosed: () => void) {
  const [entered, setEntered] = useState(false);
  const [exiting, setExiting] = useState(false);
  const timerRef = useRef<number | null>(null);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  const cancelClose = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setExiting(false);
  }, []);

  const startClose = useCallback(() => {
    if (timerRef.current !== null) {
      return;
    }
    const ms = drawerMotionMs(prefersReducedMotion());
    if (ms === 0) {
      onClosedRef.current();
      return;
    }
    setExiting(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setExiting(false);
      onClosedRef.current();
    }, ms);
  }, []);

  useEffect(() => () => cancelClose(), [cancelClose]);

  useEffect(() => {
    if (!open) {
      setEntered(false);
      return;
    }
    if (exiting) {
      return;
    }
    if (prefersReducedMotion()) {
      setEntered(true);
      return;
    }
    const frame = window.requestAnimationFrame(() => setEntered(true));
    return () => window.cancelAnimationFrame(frame);
  }, [open, exiting]);

  return { entered, exiting, startClose, cancelClose };
}
