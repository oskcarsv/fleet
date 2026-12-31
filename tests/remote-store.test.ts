import assert from "node:assert/strict";
import { once } from "node:events";
import {
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer, request, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { FileEntry, FileListing, FleetDevice } from "../shared/types.ts";

// A stand-in for ssh that runs the remote command here, to test the whole path without a second Mac.
const base = await realpath(await mkdtemp(join(tmpdir(), "fleet-ssh-")));
const root = join(base, "root");
await mkdir(join(root, "locked"), { recursive: true });
await mkdir(join(base, "bin"));
await writeFile(
  join(base, "bin", "ssh"),
  `#!/bin/sh
for command; do :; done
echo call >> '${base}/calls'
[ ! -f '${base}/slow' ] || sleep 0.3
[ ! -f '${base}/answer' ] || exec cat '${base}/answer'
exec /bin/sh -c "$command"
`,
);
await chmod(join(base, "bin", "ssh"), 0o755);
await writeFile(join(root, "taken.txt"), "first");
process.env.PATH = `${join(base, "bin")}:${process.env.PATH}`;
process.env.FLEET_FILES_ROOT = root;
const { filesOf } = await import("../server/services/files/index.ts");
const { sendError, sendJson } = await import("../server/http/respond.ts");

const air = {
  id: "macbook-air",
  name: "MacBook Air",
  isHost: false,
  online: true,
  tailscaleIp: "100.64.0.2",
};
const files = filesOf(air as FleetDevice);
const server = createServer((req, res) => {
  const { pathname, searchParams: query } = new URL(req.url!, "http://x");
  const path = query.get("path")!;
  const work =
    req.method === "POST"
      ? files
          .receive(req, { directory: root, name: path, overwrite: false })
          .then((saved) => sendJson(res, saved))
      : pathname === "/list"
        ? files.list(path).then((listing) => sendJson(res, listing))
        : files.send(req, res, path, true);
  work.catch((error: unknown) => sendError(req, res, error));
}).listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address() as AddressInfo;
const url = (route: string, path: string) =>
  `http://127.0.0.1:${port}/${route}?path=${encodeURIComponent(path)}`;
after(async () => {
  server.close();
  server.closeAllConnections();
  await chmod(join(root, "locked"), 0o755);
  await rm(base, { recursive: true, force: true });
});

test("uploads, lists and downloads on the other Mac", async () => {
  const saved = await fetch(url("save", "new file.txt"), { method: "POST", body: "content" });
  assert.equal(saved.status, 200);
  const entry = (await saved.json()) as FileEntry;
  assert.deepEqual([entry.path, entry.sizeBytes], [join(root, "new file.txt"), 7]);
  const listing = (await (await fetch(url("list", root))).json()) as FileListing;
  assert.deepEqual(listing.entries.map((e) => e.name).sort(), ["locked", "new file.txt", "taken.txt"]);
  assert.equal(await (await fetch(url("get", "new file.txt"))).text(), "content");
  assert.equal((await fetch(url("get", "/etc/passwd"))).status, 403);
});

test("answers with the reason while the upload is still being sent", async () => {
  const headers = { "Content-Length": 50_000_000 };
  const upload = request(url("save", "taken.txt"), { method: "POST", headers });
  upload.on("error", () => {}); // The rest of the body is refused.
  upload.write(Buffer.alloc(1_000_000));
  const [response] = (await once(upload, "response")) as [IncomingMessage];
  assert.equal(response.statusCode, 409);
  upload.destroy();
  assert.equal(await readFile(join(root, "taken.txt"), "utf8"), "first");
});

test("leaves nothing behind when the browser goes away", async () => {
  const upload = request(url("save", "half.txt"), { method: "POST", headers: { "Content-Length": 1000 } });
  upload.on("error", () => {});
  upload.write("half");
  const isPart = (name: string) => name.startsWith(".fleet-upload-") || name === "half.txt";
  const settle = async (count: number) => {
    while ((await readdir(root)).filter(isPart).length !== count) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  await settle(1);
  upload.destroy();
  await settle(0);
});

test("believes only a size that is a number", async (t) => {
  t.after(() => rm(join(base, "answer")));
  for (const size of ["", "Infinity", "-1", "1.5", "99999999999999999999"]) {
    await writeFile(join(base, "answer"), `/x/taken.txt\0${size}\n`);
    assert.equal((await fetch(url("get", "taken.txt"))).status, 502, size);
  }
});

test("does not start a download for a browser that has gone", async () => {
  const calls = async () => (await readFile(join(base, "calls"), "utf8")).split("\n").length - 1;
  await appendFile(join(base, "slow"), "");
  const before = await calls();
  const download = request(url("get", "taken.txt")).end();
  download.on("error", () => {});
  while ((await calls()) === before) await new Promise((resolve) => setTimeout(resolve, 10));
  download.destroy();
  await new Promise((resolve) => setTimeout(resolve, 800));
  await rm(join(base, "slow"));
  assert.equal((await calls()) - before, 1); // It asked for the size, and for nothing after that.
});

test("reports a folder that may not be read instead of an empty one", async () => {
  await chmod(join(root, "locked"), 0o311);
  assert.equal((await fetch(url("list", "locked"))).status, 403);
});
