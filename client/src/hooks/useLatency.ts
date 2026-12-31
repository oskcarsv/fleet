import { useEffect } from "react";
import type { PingResponse } from "../../../shared/types";
import { api } from "../lib/api";

const EVERY_MS = 30_000;

/** Measures the way to these devices while the page is visible. The results arrive with the device list. */
export function useLatency(ids: string[]): void {
  const list = ids.join();
  useEffect(() => {
    if (!list) return;
    const measure = () => {
      if (document.hidden) return;
      for (const id of list.split(",")) api<PingResponse>("devices/" + id + "/ping").catch(() => {});
    };
    measure();
    const timer = setInterval(measure, EVERY_MS);
    return () => clearInterval(timer);
  }, [list]);
}
