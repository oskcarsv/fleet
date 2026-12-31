/** Keyboard Lock, which only Chromium browsers have. TypeScript does not know it. */
export interface KeyboardLock {
  lock(): Promise<void>;
  unlock(): void;
}

type Page = Pick<
  Document,
  "documentElement" | "fullscreenElement" | "exitFullscreen" | "addEventListener" | "removeEventListener"
>;

/**
 * Sends browser shortcuts such as ⌘W to the page. Browsers allow that only in
 * full screen, so both begin and end together, whichever ends first.
 */
export function createKeyboardCapture(
  page: Page,
  keyboard: KeyboardLock | undefined,
  changed: (captured: boolean) => void,
) {
  let attempt = 0,
    wanted = false,
    /** In full screen for this attempt. */
    entered = false,
    captured = false;
  function set(value: boolean) {
    if (value === captured) return;
    captured = value;
    changed(value);
  }
  function leave() {
    keyboard?.unlock();
    if (page.fullscreenElement) page.exitFullscreen().catch(() => {});
  }
  function stop() {
    if (!wanted) return;
    wanted = entered = false;
    attempt++;
    set(false);
    leave();
  }
  function fullscreenChanged() {
    // Until then, the event is about an earlier full screen that has just ended.
    if (entered && !page.fullscreenElement) stop();
  }
  page.addEventListener("fullscreenchange", fullscreenChanged);
  return {
    supported: !!keyboard && !!page.documentElement.requestFullscreen,
    /** Resolves with whether the keyboard is captured. Needs a click. */
    async start(): Promise<boolean> {
      if (wanted || !keyboard) return wanted;
      const mine = ++attempt;
      wanted = true;
      try {
        await page.documentElement.requestFullscreen({ navigationUI: "hide" });
        if (mine === attempt) {
          entered = true;
          if (page.fullscreenElement) await keyboard.lock();
          else stop();
        }
      } catch {
        if (mine === attempt) stop();
      }
      // Stopped meanwhile: undo what has been granted since, unless a newer attempt uses it.
      if (mine !== attempt) {
        if (!wanted) leave();
        return false;
      }
      set(true);
      return true;
    },
    stop,
    dispose() {
      stop();
      page.removeEventListener("fullscreenchange", fullscreenChanged);
    },
  };
}
