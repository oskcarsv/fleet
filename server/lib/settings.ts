import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { DeviceId } from "../../shared/types.ts";
import { config } from "./config.ts";
import { addMac, normalizeMac } from "./mac-address.ts";

/**
 * Settings that belong to this installation and never to the repository, such
 * as network addresses for Wake-on-LAN. No clipboard content is ever stored.
 */
export interface LocalSettings {
  /** Mirror the host's pasteboard from the start. */
  clipboardSync: boolean;
  /** Ethernet and Wi-Fi addresses by device, for Wake-on-LAN. */
  macs: Partial<Record<DeviceId, string[]>>;
}

export function parseSettings(text: string): LocalSettings {
  const settings: LocalSettings = { clipboardSync: false, macs: {} };
  let raw: Record<string, unknown>;
  try {
    raw = (JSON.parse(text) ?? {}) as Record<string, unknown>;
  } catch {
    return settings;
  }
  settings.clipboardSync = raw.clipboardSync === true;
  const macs = (raw.macs ?? {}) as Record<string, unknown>;
  for (const id of ["mac-mini", "macbook-air"] as const) {
    const list = [macs[id]]
      .flat()
      .map(normalizeMac)
      .filter((mac) => mac !== null);
    if (list.length > 0) settings.macs[id] = [...new Set(list)];
  }
  return settings;
}

export function loadSettings(): LocalSettings {
  try {
    return parseSettings(readFileSync(config.localFile, "utf8"));
  } catch {
    return parseSettings(""); // No file yet.
  }
}

/** Reads the file again first, so that edits made by hand are kept. */
export function updateSettings(change: (settings: LocalSettings) => void): void {
  const settings = loadSettings();
  const before = JSON.stringify(settings);
  change(settings);
  if (JSON.stringify(settings) === before) return;
  const temporary = `${config.localFile}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(config.localFile), { recursive: true, mode: 0o700 });
    writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, config.localFile);
  } catch (error) {
    console.error(`Could not save local settings: ${(error as NodeJS.ErrnoException).code}`);
    try {
      rmSync(temporary, { force: true });
    } catch {
      // Whatever kept it from being written keeps it from being removed.
    }
  }
}

export function rememberMac(id: DeviceId, raw: unknown): void {
  const mac = normalizeMac(raw);
  if (!mac) return;
  updateSettings((settings) => {
    settings.macs[id] = addMac(settings.macs[id] ?? [], mac);
  });
}
