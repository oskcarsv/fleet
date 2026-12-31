import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { AgentProvider } from "../../shared/types.ts";
import { run } from "../lib/exec.ts";

interface KnownApp {
  /** The usual name, as in NAME.app. */
  name: string;
  provider: AgentProvider;
}

export const T3_CODE = "com.t3tools.t3code";

/** The only apps that Fleet shows the icon of, opens or quits, by bundle identifier. */
export const APPS: ReadonlyMap<string, KnownApp> = new Map([
  [T3_CODE, { name: "T3 Code (Beta)", provider: "t3" }],
  ["com.google.antigravity", { name: "Antigravity", provider: "antigravity" }],
  ["com.anthropic.claudefordesktop", { name: "Claude", provider: "claude" }],
  ["com.openai.codex", { name: "Codex", provider: "codex" }],
  ["com.todesktop.230313mzl4w4u92", { name: "Cursor", provider: "cursor" }],
  ["com.apple.Terminal", { name: "Terminal", provider: "other" }],
]);
const FOLDERS = [
  "/Applications",
  join(homedir(), "Applications"),
  "/System/Applications",
  "/System/Applications/Utilities",
];
const REMEMBER_MS = 5 * 60_000;

/** Reads one value of a property list, null when it is not there. */
export async function plistValue(file: string, key: string): Promise<string | null> {
  const { code, stdout } = await run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", "--", file]);
  return (code === 0 && stdout.trim()) || null;
}

/** Finds the known apps in the app folders of this Mac. */
export class InstalledApps {
  readonly #folders: string[];
  readonly #found = new Map<string, { until: number; path: Promise<string | null> }>();

  constructor(folders = FOLDERS) {
    this.#folders = folders;
  }

  /** Real path of the app, null when it is unknown or not installed. */
  path(id: string): Promise<string | null> {
    const known = APPS.get(id);
    if (!known) return Promise.resolve(null);
    let entry = this.#found.get(id);
    if (!entry || entry.until < performance.now()) {
      const path = this.#find(id, known.name).catch((error: Error) => {
        console.error(`apps: ${id} could not be looked up: ${error.message}`);
        return null;
      });
      entry = { until: performance.now() + REMEMBER_MS, path };
      this.#found.set(id, entry);
    }
    return entry.path;
  }

  /** Looks under the usual name first, then asks Spotlight. Only apps in the app folders count. */
  async #find(id: string, name: string): Promise<string | null> {
    for (const folder of this.#folders) {
      const app = await realApp(join(folder, `${name}.app`), id);
      if (app) return app;
    }
    // The identifier comes from the list above, so it cannot change the query.
    const { stdout } = await run("/usr/bin/mdfind", [`kMDItemCFBundleIdentifier == '${id}'`]);
    for (const path of stdout.split("\n")) {
      const app = this.#folders.includes(dirname(path)) ? await realApp(path, id) : null;
      if (app) return app;
    }
    return null;
  }
}

/** The app's path, if it has this identifier and its parts are really in there, not links to elsewhere. */
async function realApp(app: string, id: string): Promise<string | null> {
  try {
    const root = join(await realpath(dirname(app)), basename(app));
    for (const part of ["Contents/Info.plist", "Contents/Resources"])
      if ((await realpath(join(app, part))) !== join(root, part)) return null;
    return (await plistValue(join(root, "Contents/Info.plist"), "CFBundleIdentifier")) === id ? root : null;
  } catch {
    return null;
  }
}
