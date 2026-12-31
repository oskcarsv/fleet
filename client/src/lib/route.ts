import type { DeviceId } from "../../../shared/types.ts";
import { isDevice } from "./devices.ts";

export const tabs = ["Fleet", "Screen", "Terminal", "Files", "Agents"] as const;
const pages = [...tabs, "Settings"] as const;
export type Page = (typeof pages)[number];

function decodeFolder(segment?: string): string | undefined {
  if (!segment) return;
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

/** Reads #page, #page/device or #terminal/device/folder. */
export function parseHash(hash: string): { page: Page; device?: DeviceId; folder?: string } {
  const [name, id, segment] = hash.slice(1).split("/");
  const page = pages.find((p) => p.toLowerCase() === name) ?? "Fleet";
  if (!isDevice(id)) return { page };
  const folder = page === "Terminal" ? decodeFolder(segment) : undefined;
  return { page, device: id, ...(folder && { folder }) };
}
