import { useEffect, useState } from "react";
import type { LocalService } from "../../../shared/types";
import { api } from "../lib/api";

const EVERY_MS = 20_000;
// Share an in-flight read across rapid tab changes and StrictMode remounts.
let pending: Promise<LocalService[]> | undefined;

/** Refreshes while the page is visible. After a failure the last list stays. */
export function useServices() {
  const [services, setServices] = useState<LocalService[]>(),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    async function refresh() {
      if (document.hidden) return;
      try {
        pending ??= api<LocalService[]>("services").finally(() => {
          pending = undefined;
        });
        const data = await pending;
        if (active) {
          setServices(data);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      }
    }
    refresh();
    const timer = setInterval(refresh, EVERY_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return { services, failed };
}
