import { useCallback, useEffect, useState } from "react";
import type { HostApp } from "../../../shared/types";
import { api } from "../lib/api";

const EVERY_MS = 10_000;

/** The apps that Fleet can open and quit, undefined until the server answers. */
export function useHostApps() {
  const [apps, setApps] = useState<HostApp[]>();
  const refresh = useCallback(() => api<HostApp[]>("apps").then(setApps, () => {}), []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [refresh]);
  return { apps, refresh };
}
