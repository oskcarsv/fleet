import { useEffect } from "react";

/** Asks before the tab closes, in case a shortcut was meant for the Mac on screen. */
export function useUnloadGuard(active: boolean) {
  useEffect(() => {
    if (!active) return;
    function confirm(e: BeforeUnloadEvent) {
      // A new version of Fleet reloads the page as soon as the user leaves the screen.
      if (location.hash.startsWith("#screen")) e.preventDefault();
    }
    window.addEventListener("beforeunload", confirm);
    return () => window.removeEventListener("beforeunload", confirm);
  }, [active]);
}
