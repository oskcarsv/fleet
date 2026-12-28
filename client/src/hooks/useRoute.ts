import { useEffect, useState } from "react";
import type { MacId } from "../lib/devices";

export const pages = ["Fleet", "Screen", "Terminal", "Files", "Agents"] as const;
export type Page = (typeof pages)[number];

function decodeFolder(segment?: string): string | undefined {
  if (!segment) return;
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

/** The address is #page/device, or #terminal/device/folder to start there. */
export function useRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    function changed() {
      setHash(location.hash);
      document.querySelector("main")?.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  const [name, id, segment] = hash.slice(1).split("/");
  const page = pages.find((p) => p.toLowerCase() === name) ?? "Fleet";
  const device: MacId = id === "macbook-air" ? "macbook-air" : "mac-mini";
  const folder = page === "Terminal" ? decodeFolder(segment) : undefined;
  /** Leaves the folder without a new entry in the browser's history. */
  function clearFolder(to: MacId = device) {
    const next = "#terminal/" + to;
    history.replaceState(history.state, "", next);
    setHash(next);
  }
  function openDevice(to: MacId) {
    if (folder) clearFolder(to);
    else location.hash = page.toLowerCase() + "/" + to;
  }
  return { page, device, folder, clearFolder, openDevice };
}
