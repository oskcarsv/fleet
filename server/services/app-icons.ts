import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { HttpError } from "../lib/errors.ts";
import { run } from "../lib/exec.ts";
import { APPS, InstalledApps, plistValue } from "./installed-apps.ts";

/** Enough for a sharp picture of 24 points on any screen. */
const PIXELS = 128;
const FOUND_MS = 60 * 60_000;
const MISSING_MS = 5 * 60_000;

export interface AppIcon {
  png: Buffer;
  etag: string;
}

/** Icons of apps installed on this Mac. They stay in memory and are never written into the project. */
export class AppIcons {
  readonly #installed: InstalledApps;
  readonly #cache = new Map<string, { until: number; icon: Promise<AppIcon | null> }>();

  constructor(installed = new InstalledApps()) {
    this.#installed = installed;
  }

  async get(id: string): Promise<AppIcon> {
    if (!APPS.has(id)) throw new HttpError("Unknown app", "unknown_app", 404);
    let entry = this.#cache.get(id);
    if (!entry || entry.until < performance.now()) {
      const icon = this.#load(id).catch((error: Error) => {
        console.error(`app icon: ${id} failed: ${error.message}`);
        return null;
      });
      const created = { until: performance.now() + FOUND_MS, icon };
      entry = created;
      this.#cache.set(id, created);
      // It may be installed later.
      void icon.then((found) => {
        if (!found) created.until = performance.now() + MISSING_MS;
      });
    }
    const icon = await entry.icon;
    if (!icon) throw new HttpError("This app has no icon here", "icon_missing", 404);
    return icon;
  }

  async #load(id: string): Promise<AppIcon | null> {
    const app = await this.#installed.path(id);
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
