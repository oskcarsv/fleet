import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { after, describe, test } from "node:test";
import { exactly } from "../server/services/files/limits.ts";
import {
  EXIT,
  fileInfoScript,
  listScript,
  parseListing,
  readScript,
  saveScript,
} from "../server/services/files/remote-scripts.ts";

// The scripts are made for the other Mac, but work the same without SSH.
const base = await realpath(await mkdtemp(join(tmpdir(), "fleet-remote-")));
const root = join(base, "root");
const LINES = "ends with newline\n";
await mkdir(join(root, LINES), { recursive: true });
await mkdir(join(root, "docs"));
await mkdir(join(base, "root-2"));
await writeFile(join(base, "secret.txt"), "top secret");
await writeFile(join(root, "hello.txt"), "hello");
await writeFile(join(root, LINES, "inner.txt"), "inner");
await writeFile(join(root, "a\n@@Directory|1|1|.name"), "x");
await symlink(join(base, "secret.txt"), join(root, "escape"));
await symlink(join(base, "missing"), join(root, "dangling"));
await symlink("docs", join(root, "inside"));
after(() => rm(base, { recursive: true, force: true }));

const sh = (script: string, input = "") => spawnSync("/bin/sh", ["-c", script], { input, encoding: "utf8" });
const save = (over: object, input: string) =>
  sh(
    saveScript(root, {
      directory: "docs",
      name: "it's.txt",
      overwrite: false,
      size: input.length,
      id: "x",
      ...over,
    }),
    input,
  );

describe("remote file scripts", () => {
  test("list a folder without following links out of the root", () => {
    const { status, stdout } = sh(listScript(root, undefined));
    assert.equal(status, 0);
    const listing = parseListing(stdout);
    assert.equal(listing.root, root);
    assert.equal(listing.path, root);
    const byName = new Map(listing.entries.map((entry) => [entry.name, entry]));
    assert.deepEqual([...byName.keys()].sort(), [
      "a\n@@Directory|1|1|.name",
      "dangling",
      "docs",
      "ends with newline\n",
      "escape",
      "hello.txt",
      "inside",
    ]);
    assert.equal(byName.get("inside")?.isDirectory, true);
    assert.equal(byName.get(LINES)?.path, join(root, LINES));
    assert.equal(byName.get("hello.txt")?.sizeBytes, 5);
    assert.notEqual(byName.get("escape")?.sizeBytes, "top secret".length);
  });

  test("keep newlines at the end of a folder name", () => {
    const { path, entries } = parseListing(sh(listScript(root, join(root, LINES))).stdout);
    assert.equal(path, join(root, LINES));
    assert.deepEqual(
      entries.map((entry) => entry.path),
      [join(root, LINES, "inner.txt")],
    );
  });

  test("tell nothing about paths outside the root", () => {
    const code = (path: string) => sh(fileInfoScript(root, path)).status;
    for (const path of [
      join(base, "secret.txt"),
      join(base, "missing"),
      join(base, "no/such/folder"),
      join(base, "root-2"),
      join(root, "escape"),
      join(root, "dangling"),
      join(root, "dangling/x"),
      "/",
      "/etc/passwd",
    ]) {
      assert.equal(code(path), EXIT.outside, path);
    }
    assert.equal(code(join(root, "missing/file")), EXIT.missing);
    assert.equal(code("docs"), EXIT.notFile);
    assert.equal(code("hello.txt"), 0);
    for (const path of ["..", "../secret.txt", "docs/../../secret.txt", "a\0b"]) {
      assert.throws(() => fileInfoScript(root, path), { code: "path_forbidden" });
    }
  });

  test("treat names as data, never as shell code", async () => {
    for (const path of ["$(touch pwned)", "`touch pwned`", "'; touch pwned; '", "-rf"]) {
      const result = spawnSync("/bin/sh", ["-c", listScript(root, path)], { cwd: base });
      assert.equal(result.status, EXIT.missing);
    }
    assert.ok(!(await readdir(base)).includes("pwned"));
  });

  test("read a file up to the announced size", () => {
    assert.equal(sh(readScript(root, "hello.txt", 5)).stdout, "hello");
    assert.equal(sh(readScript(root, "hello.txt", 2)).stdout, "he");
  });

  test("save complete files only and leave nothing behind", async () => {
    const saved = save({}, "one");
    assert.equal(saved.status, 0);
    assert.equal(saved.stdout.split("\0")[0], join(root, "docs"));
    assert.ok(Number(saved.stdout.split("\0")[1]) > 0);
    assert.equal(save({}, "two").status, EXIT.exists);
    assert.equal(save({ overwrite: true, size: 99 }, "cut off").status, EXIT.incomplete);
    assert.equal(await readFile(join(root, "docs", "it's.txt"), "utf8"), "one");
    assert.equal(save({ overwrite: true }, "two").status, 0);
    assert.equal(await readFile(join(root, "docs", "it's.txt"), "utf8"), "two");
    // What replaces a private file or a script gets the same permissions.
    for (const mode of [0o600, 0o755]) {
      await chmod(join(root, "docs", "it's.txt"), mode);
      assert.equal(save({ overwrite: true }, "two").status, 0);
      assert.equal((await stat(join(root, "docs", "it's.txt"))).mode & 0o777, mode);
    }
    assert.equal(save({ directory: join(base, "root-2") }, "x").status, EXIT.outside);
    assert.deepEqual(await readdir(join(root, "docs")), ["it's.txt"]);
  });

  test("are valid for a strict POSIX shell", () => {
    for (const script of [listScript(null, "/a"), readScript(null, "a", 1), fileInfoScript(root, "a")]) {
      execFileSync("/bin/dash", ["-n", "-c", script]);
    }
  });
});

test("a transfer must have the announced size", async () => {
  const send = (chunks: string[]) =>
    pipeline(Readable.from(chunks.map((c) => Buffer.from(c))), exactly(4), (s) => s.resume());
  await send(["ab", "cd"]);
  await assert.rejects(send(["ab"]), { code: "remote_failed" });
  await assert.rejects(send(["abcd", "e"]), { code: "remote_failed" });
});
