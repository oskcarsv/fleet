import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { HttpError } from "../server/lib/errors.ts";
import { AppIcons } from "../server/services/app-icons.ts";
import { InstalledApps } from "../server/services/installed-apps.ts";

const ID = "com.google.antigravity";
const PNG = join(import.meta.dirname, "../client/public/fleet-512.png");

describe("app icon lookup", () => {
  let base: string, icns: string;
  before(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), "fleet-apps-")));
    process.env.TMPDIR = base; // Only this file's own leftovers count below.
    icns = join(base, "sample.icns");
    assert.equal(spawnSync("sips", ["-s", "format", "icns", PNG, "--out", icns]).status, 0);
  });
  after(() => rm(base, { recursive: true, force: true }));

  /** An app folder with one app in it. */
  async function folderWith(id: string, iconFile?: string) {
    const folder = await mkdtemp(join(base, "apps-"));
    const contents = join(folder, "Antigravity.app/Contents");
    await mkdir(join(contents, "Resources"), { recursive: true });
    const icon = iconFile ? `<key>CFBundleIconFile</key><string>${iconFile}</string>` : "";
    await writeFile(
      join(contents, "Info.plist"),
      `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string>${icon}</dict></plist>`,
    );
    return { folder, contents, resources: join(contents, "Resources") };
  }
  const missing = (folder: string) =>
    assert.rejects(
      new AppIcons(new InstalledApps([folder])).get(ID),
      (error) => error instanceof HttpError && error.status === 404 && error.code === "icon_missing",
    );

  test("converts the icon that the app names, with or without its extension", async () => {
    for (const named of ["icon.icns", "icon"]) {
      const { folder, resources } = await folderWith(ID, named);
      await cp(icns, join(resources, "icon.icns"));
      const { png } = await new AppIcons(new InstalledApps([folder])).get(ID);
      assert.equal(png.toString("latin1", 1, 4), "PNG");
      assert.equal(png.readUInt32BE(16), 128);
    }
  });

  test("keeps it in memory, and converts it once for callers at the same time", async () => {
    const { folder, resources } = await folderWith(ID, "icon.icns");
    await cp(icns, join(resources, "icon.icns"));
    const icons = new AppIcons(new InstalledApps([folder]));
    const [first, second] = await Promise.all([icons.get(ID), icons.get(ID)]);
    assert.equal(first, second);
    await rm(folder, { recursive: true });
    assert.equal(await icons.get(ID), first);
  });

  test("does not leave the app", async () => {
    const outside = await folderWith(ID, "../../../../sample.icns");
    await missing(outside.folder);
    const link = await folderWith(ID, "icon.icns");
    await symlink(icns, join(link.resources, "icon.icns"));
    await missing(link.folder);
  });

  test("does not follow an app, or a folder in it, that is a link", async () => {
    const real = await folderWith(ID, "icon.icns");
    await cp(icns, join(real.resources, "icon.icns"));
    for (const part of ["", "Contents", "Contents/Resources", "Contents/Info.plist"]) {
      const { folder } = await folderWith(ID, "icon.icns");
      const target = join(folder, "Antigravity.app", part);
      await rm(target, { recursive: true });
      await symlink(join(real.folder, "Antigravity.app", part), target);
      await missing(folder);
    }
  });

  test("has none for another app under the same name, or without a usable icon", async () => {
    const other = await folderWith("com.example.other", "icon.icns");
    await cp(icns, join(other.resources, "icon.icns"));
    await missing(other.folder);
    await missing((await folderWith(ID)).folder);
    await missing((await folderWith(ID, "absent.icns")).folder);
    const broken = await folderWith(ID, "icon.icns");
    await writeFile(join(broken.resources, "icon.icns"), "not a picture");
    await missing(broken.folder);
  });

  test("leaves no temporary files", async () => {
    const left = (await readdir(base)).filter((name) => name.startsWith("fleet-icon-"));
    assert.deepEqual(left, []);
  });
});
