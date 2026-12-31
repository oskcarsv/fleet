import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { run } from "../server/lib/exec.ts";

const module = (path: string) => JSON.stringify(new URL(path, import.meta.url).href);

describe("running programs", () => {
  test("ends everything that a program has started once its time is up", async () => {
    const started = performance.now();
    const sleep = `sleep 61.${process.pid}`; // No other run looks for the same.
    // The inner program would keep the output open for a minute.
    await assert.rejects(run("/bin/sh", ["-c", sleep + " & wait"], { timeoutMs: 200 }), /timed out/);
    assert.ok(performance.now() - started < 5000);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal((await run("/usr/bin/pgrep", ["-f", sleep])).stdout, "");
  });

  test("ends a program that writes too much", async () => {
    await assert.rejects(run("/usr/bin/yes", [], { maxBytes: 100_000 }), /too much output/);
  });

  test("reports a missing program, and works in the usual case", async () => {
    await assert.rejects(run("/nonexistent", []), /ENOENT/);
    assert.deepEqual(await run("/bin/cat", [], { input: "ñ" }), { code: 0, stdout: "ñ", stderr: "" });
  });

  test("does not take Fleet down when no file can be opened any more", () => {
    // In a process of its own, with room for few files, of which none is left.
    const script = `
      import { openSync } from "node:fs";
      import { EventEmitter } from "node:events";
      import { run } from ${module("../server/lib/exec.ts")};
      import { openTerminal } from ${module("../server/services/terminal.ts")};
      import { remoteFiles } from ${module("../server/services/files/remote.ts")};
      const ws = Object.assign(new EventEmitter(), {
        OPEN: 1, readyState: 1, messages: [],
        send(text) { this.messages.push(JSON.parse(text).type); },
        close() { this.messages.push("closed"); },
      });
      const failed = [];
      console.log("ready");
      try { while (true) openSync("/dev/null"); } catch {}
      await run("/usr/bin/true", []).catch((error) => failed.push(error.code));
      const options = { session: null, create: false, folder: null, cols: 80, rows: 24 };
      openTerminal(ws, { isHost: true }, options);
      const req = Object.assign(new EventEmitter(), { headers: { "content-length": "1" } });
      const upload = { folder: "/", name: "a", overwrite: false };
      const device = { name: "Mac", online: true, dnsName: "mac.example", tailscaleIp: "100.64.0.2" };
      await remoteFiles(device).receive(req, upload).catch((error) => failed.push(error.code));
      await new Promise((resolve) => setTimeout(resolve, 50));
      console.log(JSON.stringify([failed, ws.messages]));`;
    const { stdout, stderr, status } = spawnSync(
      "/bin/sh",
      ["-c", 'ulimit -n 128; exec "$0" --input-type=module -e "$1"', process.execPath, script],
      { encoding: "utf8", timeout: 20_000 },
    );
    assert.equal(status, 0, stderr);
    assert.deepEqual(stdout.trim().split("\n"), [
      "ready",
      JSON.stringify([
        ["EMFILE", "EMFILE"],
        ["error", "closed"],
      ]),
    ]);
  });
});
