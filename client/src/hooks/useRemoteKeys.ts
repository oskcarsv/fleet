import { useLayoutEffect, useMemo, useState } from "react";
import { createKeys, type KeyTarget } from "../lib/keys";

/** Keys for the Mac on screen. Nothing stays held when the page loses focus. */
export function useRemoteKeys(target: KeyTarget) {
  const remote = useMemo(() => createKeys(target), [target]);
  const [held, setHeld] = useState<number[]>([]);
  function release() {
    remote.release();
    setHeld([]);
  }
  function toggle(modifier: number) {
    remote.toggle(modifier);
    setHeld([...remote.held]);
  }
  // A layout effect, so that it lets go before the connection stops sending.
  useLayoutEffect(() => {
    window.addEventListener("blur", release);
    return () => {
      release();
      window.removeEventListener("blur", release);
    };
  }, [remote]);
  return { remote, held, toggle, release };
}
