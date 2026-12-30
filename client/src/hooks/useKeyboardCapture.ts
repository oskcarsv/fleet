import { useEffect, useRef, useState } from "react";
import { toast } from "../lib/feedback";
import { createKeyboardCapture, type KeyboardLock } from "../lib/keyboard-capture";

/** Capturing ends by itself when it is no longer allowed, or when the page closes. */
export function useKeyboardCapture(allowed: boolean) {
  const [captured, setCaptured] = useState(false);
  const capture = useRef<ReturnType<typeof createKeyboardCapture>>(undefined);
  useEffect(() => {
    if (!allowed) return;
    const { keyboard } = navigator as Navigator & { keyboard?: KeyboardLock };
    const current = createKeyboardCapture(document, keyboard, setCaptured);
    capture.current = current;
    return () => {
      current.dispose();
      capture.current = undefined;
    };
  }, [allowed]);
  async function start() {
    const current = capture.current;
    if (!current) return;
    if (!current.supported)
      toast("This browser can’t capture shortcuts. Use More for ⌘W, ⌘T, ⌘Q and others.");
    else if (!(await current.start()) && capture.current === current)
      toast("The browser didn’t allow it. Try Capture keyboard again.");
  }
  return { captured, start, stop: () => capture.current?.stop() };
}
