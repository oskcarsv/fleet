import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import type { WebSocket } from "ws";
import { endPrograms, run, until } from "../server/lib/exec.ts";
import { sshArgs } from "../server/lib/ssh.ts";
import { endTerminals, openTerminal } from "../server/services/terminal.ts";
import type { FleetDevice } from "../shared/types.ts";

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

  test("lets programs finish when Fleet stops, but not for long", async () => {
    const quick = run("/bin/sh", ["-c", "sleep 0.1; echo done"]);
    const sleep = `sleep 62.${process.pid}`;
    const slow = run("/bin/sh", ["-c", sleep + " & wait"]);
    await endPrograms(500);
    assert.equal((await quick).stdout, "done\n");
    assert.equal((await slow).code, null);
    assert.equal((await run("/usr/bin/pgrep", ["-f", sleep])).stdout, "");
  });

  test("opens an SSH connection of its own, which ends with the program", () => {
    const args = sshArgs({ online: true, tailscaleIp: "100.64.0.2" } as FleetDevice).join(" ");
    assert.match(args, /-o ControlMaster=no -o ControlPath=none .*--/);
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

describe("terminals", () => {
  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };

  test("a bridge that is told to end takes a stubborn shell with it", async () => {
    const bridge = fileURLToPath(new URL("../server/pty_bridge.py", import.meta.url));
    const shell = "trap '' HUP; echo pid $$.; while :; do sleep 0.1; done";
    const child = spawn("/usr/bin/python3", ["-I", bridge, "80", "24", "/bin/sh", "-c", shell], {
      stdio: ["pipe", "pipe", "inherit", "pipe"],
    });
    let output = "";
    child.stdout!.on("data", (chunk: Buffer) => (output += chunk));
    await until(() => /pid \d+\./.test(output), 5000);
    const pid = Number(/pid (\d+)\./.exec(output)?.[1]);
    assert.ok(alive(pid));
    child.kill();
    await once(child, "exit", { signal: AbortSignal.timeout(6000) });
    const survived = alive(pid);
    if (survived) process.kill(pid, "SIGKILL");
    assert.equal(survived, false);
  });

  test("have a limit, and all of them end with Fleet", async () => {
    const shell = process.env.SHELL;
    process.env.SHELL = "/bin/sh";
    const viewers: EventEmitter[] = [];
    let ready = 0;
    const open = () => {
      const ws = Object.assign(new EventEmitter(), {
        ...{ OPEN: 1, readyState: 1, bufferedAmount: 0, close() {} },
        send: () => void (seen ||= !!++ready),
      });
      let seen = false;
      const options = { session: null, create: false, folder: "/", cols: 80, rows: 24 };
      openTerminal(ws as unknown as WebSocket, { isHost: true } as FleetDevice, options);
      viewers.push(ws);
    };
    try {
      for (let i = 0; i < 32; i++) open();
      assert.throws(open, { code: "too_many" });
      await until(() => ready >= 32, 10_000);
    } finally {
      process.env.SHELL = shell;
      for (const ws of viewers) ws.emit("close");
    }
    await endTerminals(4000);
    assert.equal((await run("/usr/bin/pgrep", ["-P", String(process.pid), "-f", "pty_bridge"])).stdout, "");
    open();
    viewers.at(-1)!.emit("close");
    await endTerminals(4000);
  });

  test("Python ignores modules in the current folder", async () => {
    for (const file of ["power", "terminal"]) {
      const code = await readFile(new URL(`../server/services/${file}.ts`, import.meta.url), "utf8");
      assert.match(code, /python3(",\s*\[")? ?-I/, file);
    }
  });
});
