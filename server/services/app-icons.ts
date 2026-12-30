import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { HttpError } from "../lib/errors.ts";
import { run } from "../lib/exec.ts";

/** The only apps whose icon Fleet hands out, by bundle identifier, with their usual name. */
export const APPS: ReadonlyMap<string, string> = new Map([
  ["com.t3tools.t3code", "T3 Code (Beta)"],
  ["com.google.antigravity", "Antigravity"],
  ["com.anthropic.claudefordesktop", "Claude"],
  ["com.openai.codex", "Codex"],
  ["com.todesktop.230313mzl4w4u92", "Cursor"],
  ["com.apple.Terminal", "Terminal"],
]);
const FOLDERS = [
  "/Applications",
  join(homedir(), "Applications"),
  "/System/Applications",
  "/System/Applications/Utilities",
];
/** Enough for a sharp picture of 24 points on any screen. */
const PIXELS = 128;
const FOUND_MS = 60 * 60_000;
const MISSING_MS = 5 * 60_000;

export interface AppIcon {
  png: Buffer;
  etag: string;
}

/** Reads one value of a property list, null when it is not there. */
async function plistValue(file: string, key: string): Promise<string | null> {
  const { code, stdout } = await run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", "--", file]);
  return (code === 0 && stdout.trim()) || null;
}

/** Icons of apps installed on this Mac. They stay in memory and are never written into the project. */
export class AppIcons {
  readonly #folders: string[];
  readonly #cache = new Map<string, { until: number; icon: Promise<AppIcon | null> }>();

  constructor(folders = FOLDERS) {
    this.#folders = folders;
  }

  async get(id: string): Promise<AppIcon> {
    const name = APPS.get(id);
    if (!name) throw new HttpError("Unknown app", "unknown_app", 404);
    let entry = this.#cache.get(id);
    if (!entry || entry.until < Date.now()) {
      const icon = this.#load(id, name).catch((error: Error) => {
        console.error(`app icon: ${id} failed: ${error.message}`);
        return null;
      });
      const created = { until: Date.now() + FOUND_MS, icon };
      entry = created;
      this.#cache.set(id, created);
      // It may be installed later.
      void icon.then((found) => {
        if (!found) created.until = Date.now() + MISSING_MS;
      });
    }
    const icon = await entry.icon;
    if (!icon) throw new HttpError("This app has no icon here", "icon_missing", 404);
    return icon;
  }

  async #load(id: string, name: string): Promise<AppIcon | null> {
    const app = await this.#find(id, name);
    if (!app) return null;
    const file = await iconFile(app);
    if (!file) return null;
    const folder = await mkdtemp(join(tmpdir(), "fleet-icon-"));
    try {
      const out = join(folder, "icon.png");
      const result = await run("/usr/bin/sips", [
        ...["-s", "format", "png", "-Z", String(PIXELS)],
        ...[file, "--out", out],
      ]);
      if (result.code !== 0) throw new Error("sips could not convert it");
      const png = await readFile(out);
      return { png, etag: `"${createHash("sha256").update(png).digest("base64url").slice(0, 22)}"` };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  /** Looks under the usual name first, then asks Spotlight. Only apps in the app folders count. */
  async #find(id: string, name: string): Promise<string | null> {
    const matches = async (app: string) =>
      (await isRealApp(app)) &&
      (await plistValue(join(app, "Contents/Info.plist"), "CFBundleIdentifier")) === id;
    for (const folder of this.#folders) {
      const app = join(folder, `${name}.app`);
      if (await matches(app)) return app;
    }
    // The identifier comes from the list above, so it cannot change the query.
    const { stdout } = await run("/usr/bin/mdfind", [`kMDItemCFBundleIdentifier == '${id}'`]);
    for (const app of stdout.split("\n")) {
      if (this.#folders.includes(dirname(app)) && (await matches(app))) return app;
    }
    return null;
  }
}

/** Whether the parts that Fleet reads are really in that folder, and not links to somewhere else. */
async function isRealApp(app: string): Promise<boolean> {
  try {
    const root = join(await realpath(dirname(app)), basename(app));
    for (const part of ["Contents/Info.plist", "Contents/Resources"])
      if ((await realpath(join(app, part))) !== join(root, part)) return false;
    return true;
  } catch {
    return false;
  }
}

/** The .icns file that the app names, as long as it is really inside the app. */
async function iconFile(app: string): Promise<string | null> {
  const named = await plistValue(join(app, "Contents/Info.plist"), "CFBundleIconFile");
  if (!named || basename(named) !== named) return null;
  const resources = join(app, "Contents/Resources");
  const file = join(resources, named.endsWith(".icns") ? named : `${named}.icns`);
  const [root, real] = await Promise.all([realpath(resources), realpath(file)]).catch(() => [null, null]);
  return root && real && dirname(real) === root ? real : null;
}
