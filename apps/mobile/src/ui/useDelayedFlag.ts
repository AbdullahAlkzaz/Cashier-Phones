import { useEffect, useRef, useState } from "react";

/** Shows true only after delayMs; once shown stays true for at least minVisibleMs. */
export function useDelayedFlag(active: boolean, delayMs = 150, minVisibleMs = 300): boolean {
  const [visible, setVisible] = useState(false);
  const shownAt = useRef<number | null>(null);
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (showTimer.current) { clearTimeout(showTimer.current); showTimer.current = null; }
    if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }

    if (active) {
      if (visible) return;
      showTimer.current = setTimeout(() => {
        shownAt.current = Date.now();
        setVisible(true);
      }, delayMs);
      return () => {
        if (showTimer.current) { clearTimeout(showTimer.current); showTimer.current = null; }
      };
    }

    if (!visible) {
      shownAt.current = null;
      return;
    }
    const elapsed = shownAt.current ? Date.now() - shownAt.current : minVisibleMs;
    const remaining = Math.max(0, minVisibleMs - elapsed);
    hideTimer.current = setTimeout(() => {
      shownAt.current = null;
      setVisible(false);
    }, remaining);
    return () => {
      if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
    };
  }, [active, delayMs, minVisibleMs, visible]);

  useEffect(() => {
    return () => {
      if (showTimer.current) clearTimeout(showTimer.current);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  return visible;
}
