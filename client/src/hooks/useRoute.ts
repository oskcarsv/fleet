import { useEffect, useState } from "react";
import type { DeviceId } from "../../../shared/types";
import { parseHash } from "../lib/route";

/**
 * The address is #page. A link may add a device, as #page/device, and a folder
 * for the terminal. The device then becomes the selected one everywhere. Both
 * leave the address, so that going back does not select it again.
 */
export function useRoute() {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  const [chosen, setChosen] = useState<string | undefined>(() => route.device ?? localStorage.fleetDevice);
  const { page, folder } = route;
  useEffect(() => {
    function changed() {
      const next = parseHash(location.hash);
      if (next.device) choose(next.device);
      if (next.device) shorten(next.page);
      setRoute(next);
    }
    function moved() {
      changed();
      document.querySelector("main")?.scrollTo(0, 0);
    }
    changed();
    window.addEventListener("hashchange", moved);
    return () => window.removeEventListener("hashchange", moved);
  }, []);
  function choose(device: DeviceId) {
    localStorage.fleetDevice = device;
    setChosen(device);
  }
  function shorten(to: string) {
    history.replaceState(history.state, "", "#" + to.toLowerCase());
  }
  /** Leaves the folder without a new entry in the browser's history. */
  function clearFolder() {
    shorten(page);
    setRoute({ page });
  }
  return {
    page,
    folder,
    /** As stored, so it may be a device that Fleet does not know. */
    chosen,
    clearFolder,
    openDevice(device: DeviceId) {
      choose(device);
      if (folder) clearFolder();
    },
  };
}
