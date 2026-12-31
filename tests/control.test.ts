import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { AgentMonitor } from "../server/collectors/agents/monitor.ts";
import {
  completeProcesses,
  processId,
  runsFleet,
  type ProcessRow,
} from "../server/collectors/agents/processes.ts";
import { HttpError } from "../server/lib/errors.ts";
import { RateLimit } from "../server/lib/rate-limit.ts";
import { AppControl, parseAppRequest, type AppSystem } from "../server/services/app-control.ts";
import { parseStopRequest, ProcessControl } from "../server/services/process-control.ts";
import type { CodingAgentSession, T3State } from "../shared/types.ts";

const { parseMessageRequest, sendT3Message } = await import("../server/services/t3-messages.ts");

const fails = (code: string) => (error: unknown) => {
  assert.ok(error instanceof HttpError, String(error));
  assert.equal(error.code, code);
  return true;
};
const row = (pid: number, command: string, more: Partial<ProcessRow> = {}): ProcessRow => ({
  pid,
  ppid: 1,
  state: "S",
  cpuPercent: 0,
  rssKb: 1,
  elapsed: 100,
  cpuSeconds: 0,
  command,
  ...more,
});

describe("limits", () => {
  test("do not freeze when the clock is set back", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 2) });
    const limit = new RateLimit(1, 20);
    limit.take("phone");
    assert.throws(() => limit.take("phone"), HttpError);
    t.mock.timers.setTime(0);
    const end = performance.now() + 30;
    while (performance.now() < end);
    limit.take("phone");
  });
});

describe("opening and quitting apps", () => {
  const CURSOR = "com.todesktop.230313mzl4w4u92";
  const main = "/Applications/Cursor.app/Contents/MacOS/Cursor";
  /** A Mac with only Cursor installed. Nothing here reaches the real one. */
  function mac({ running = false, obeys = true, ppid = 1 } = {}) {
    const calls: string[][] = [];
    const system: AppSystem = {
      installed: { path: async (id) => (id === CURSOR ? "/Applications/Cursor.app" : null) },
      processes: async () => ({
        at: 1000,
        rows: [
          row(80, `/Volumes/Other${main}`),
          ...(running ? [row(ppid === 1 ? 70 : process.pid, main, { ppid })] : []),
        ],
      }),
      run: async (command, args) => {
        calls.push([command, ...args]);
        if (obeys) running = !running;
        return { code: 0, stdout: "1", stderr: "" };
      },
    };
    return { apps: new AppControl(system, 0), calls };
  }

  test("accepts only confirmed actions on the known apps", () => {
    const good = { bundleId: CURSOR, action: "quit", confirm: true };
    assert.equal(parseAppRequest(good).action, "quit");
    for (const [change, code] of [
      [{ confirm: undefined }, "confirmation_required"],
      [{ confirm: "true" }, "confirmation_required"],
      [{ bundleId: "com.apple.finder" }, "unknown_app"],
      [{ bundleId: `${CURSOR}" & do shell script "id` }, "unknown_app"],
      [{ bundleId: "__proto__" }, "unknown_app"],
      [{ bundleId: [CURSOR] }, "unknown_app"],
      [{ action: "kill" }, "invalid_action"],
      [{ bundleId: "com.t3tools.t3code" }, "threads_confirmation_required"],
    ] as const)
      assert.throws(() => parseAppRequest({ ...good, ...change }), fails(code), JSON.stringify(change));
    assert.throws(() => parseAppRequest(null), fails("confirmation_required"));
    assert.ok(parseAppRequest({ ...good, bundleId: "com.t3tools.t3code", stopThreads: true }));
  });

  test("lists the installed ones and whether they run", async () => {
    const [app, ...others] = await mac({ running: true }).apps.list();
    assert.deepEqual(app, { bundleId: CURSOR, name: "Cursor", provider: "cursor", running: true });
    assert.equal(others.length, 0);
    assert.equal((await mac().apps.list())[0]!.running, false);
  });

  test("runs one program with separate arguments, and only when there is something to do", async () => {
    const closed = mac();
    assert.deepEqual(await closed.apps.act({ bundleId: CURSOR, action: "open" }), {
      ok: true,
      running: true,
    });
    assert.deepEqual(closed.calls, [["/usr/bin/open", "/Applications/Cursor.app"]]);

    const open = mac({ running: true });
    assert.deepEqual(await open.apps.act({ bundleId: CURSOR, action: "quit" }), { ok: true, running: false });
    assert.equal(open.calls[0]![0], "/usr/bin/osascript");
    // Only the process of the installed copy, not the other one that is open.
    assert.deepEqual(open.calls[0]!.slice(-3), [CURSOR, "/Applications/Cursor.app", "70"]);
    assert.ok(!open.calls[0]!.slice(0, -3).some((argument) => argument.includes(CURSOR)));

    const idle = mac();
    assert.equal((await idle.apps.act({ bundleId: CURSOR, action: "quit" })).running, false);
    assert.equal(idle.calls.length, 0);
  });

  test("says when an app stays open, is missing, or holds Fleet", async () => {
    const stubborn = mac({ running: true, obeys: false });
    assert.equal((await stubborn.apps.act({ bundleId: CURSOR, action: "quit" })).running, true);
    await assert.rejects(
      mac().apps.act({ bundleId: "com.apple.Terminal", action: "open" }),
      fails("app_missing"),
    );
    const holder = mac({ running: true, ppid: 2 });
    await assert.rejects(holder.apps.act({ bundleId: CURSOR, action: "quit" }), fails("protected_process"));
    assert.equal(holder.calls.length, 0);
  });
});

describe("stopping processes", () => {
  const COMMAND = "claude --resume";
  const ID = processId(row(70, COMMAND), 1000);
  const session = (more: Partial<CodingAgentSession> = {}): CodingAgentSession => ({
    id: ID,
    name: "Claude Code",
    provider: "claude",
    pid: 70,
    cpuPercent: 0,
    memMb: 1,
    uptimeSeconds: 100,
    health: "active",
    command: "claude --resume",
    ...more,
  });
  /** rows are what ps shows after the list was made. */
  function control(sessions: CodingAgentSession[], rows: ProcessRow[], obeys = true) {
    const killed: string[] = [];
    let current = rows;
    const stop = new ProcessControl(
      async () => sessions,
      {
        processes: async () => ({ at: 1000, rows: current }),
        kill: (pid, signal) => {
          killed.push(`${signal} ${pid}`);
          if (obeys || signal === "SIGKILL") current = current.filter((r) => r.pid !== pid);
        },
      },
      0,
    );
    return { stop: (force = false, id = ID, more = {}) => stop.stop({ id, force, ...more }), killed };
  }

  test("accepts only confirmed requests with a listed kind of id", () => {
    assert.ok(parseStopRequest({ id: ID, force: false, confirm: true }));
    assert.throws(() => parseStopRequest({ id: ID, force: false }), fails("confirmation_required"));
    for (const id of [70, "70", "70-900", `-${ID}`, ID.replace("70", "0"), `${ID}; id`, `${ID}\n`, null])
      assert.throws(() => parseStopRequest({ id, force: false, confirm: true }), fails("invalid_process"));
    assert.throws(() => parseStopRequest({ id: ID, confirm: true }), fails("invalid_process"));
  });

  test("stops a listed process, and nothing that is not listed", async () => {
    const { stop, killed } = control([session()], [row(70, "claude --resume"), row(71, "vim")]);
    await assert.rejects(stop(false, processId(row(71, "vim"), 1000)), fails("process_missing"));
    await assert.rejects(
      stop(false, processId(row(70, COMMAND, { elapsed: 900 }), 1000)),
      fails("process_missing"),
    );
    assert.deepEqual(await stop(), { ok: true, running: false });
    assert.deepEqual(killed, ["SIGTERM 70"]);
  });

  test("leaves a process alone that took over the number", async () => {
    for (const other of [
      row(70, "claude --resume", { elapsed: 3 }), // Started later.
      row(70, "vim"),
      row(70, `${COMMAND} ${"x".repeat(400)}`),
      row(70, "claude --resume", { state: "Z" }),
    ]) {
      const { stop, killed } = control([session()], [other]);
      await assert.rejects(stop(), fails("process_missing"));
      assert.deepEqual(killed, []);
    }
  });

  test("uses force only after a request to stop had no effect", async () => {
    const { stop, killed } = control([session()], [row(70, "claude --resume")], false);
    await assert.rejects(stop(true), fails("stop_first"));
    assert.deepEqual(await stop(), { ok: true, running: true });
    assert.deepEqual(await stop(true), { ok: true, running: false });
    assert.deepEqual(killed, ["SIGTERM 70", "SIGKILL 70"]);
  });

  test("does not accept force while the process still has time to stop", async () => {
    let current = [row(70, COMMAND)];
    const killed: string[] = [];
    const control = new ProcessControl(
      async () => [session()],
      {
        processes: async () => ({ at: 1000, rows: current }),
        kill: (_pid, signal) => {
          killed.push(signal);
          setTimeout(() => (current = []), 50);
        },
      },
      5000,
    );
    const asked = control.stop({ id: ID, force: false });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(killed, ["SIGTERM"]);
    await assert.rejects(control.stop({ id: ID, force: true }), fails("stop_first"));
    assert.equal((await asked).running, false);
    await assert.rejects(control.stop({ id: ID, force: true }), fails("stop_first"));
    assert.deepEqual(killed, ["SIGTERM"]);
  });

  test("does not take a failed or partial process list for an ended process", () => {
    const line = (pid: number) => `${pid} 1 S 0.0 100 01:40 0:00.10 node\n`;
    assert.equal(completeProcesses({ code: 0, stdout: line(process.pid) }).length, 1);
    for (const result of [
      { code: 0, stdout: "" },
      { code: 0, stdout: line(process.pid + 1) },
      { code: 1, stdout: line(process.pid) },
    ])
      assert.throws(() => completeProcesses(result), fails("processes_unreadable"));
  });

  test("never stops Fleet, and T3 Code only after its own confirmation", async () => {
    const rows = [row(process.pid, COMMAND, { ppid: process.ppid }), row(process.ppid, COMMAND)];
    const [own, parent] = rows.map((r) => session({ id: processId(r, 1000), pid: r.pid })) as [
      CodingAgentSession,
      CodingAgentSession,
    ];
    const fleet = control([own, parent], rows);
    for (const { id } of [own, parent])
      await assert.rejects(fleet.stop(false, id), fails("protected_process"));
    assert.deepEqual(fleet.killed, []);
    assert.equal(runsFleet(1, []), false);

    const t3 = control([session({ provider: "t3" })], [row(70, "claude --resume")]);
    await assert.rejects(t3.stop(), fails("threads_confirmation_required"));
    assert.deepEqual(t3.killed, []);
    assert.equal((await t3.stop(false, ID, { stopThreads: true })).running, false);
  });

  describe("with real processes of this test", () => {
    let base: string;
    const children: ChildProcess[] = [];
    before(async () => {
      base = await realpath(await mkdtemp(join(tmpdir(), "fleet-control-")));
      await symlink(process.execPath, join(base, "aider")); // Listed because of its name.
    });
    after(async () => {
      for (const child of children) child.kill("SIGKILL");
      await rm(base, { recursive: true, force: true });
    });

    test("finds its own child by number and start, stops it, then uses force", async () => {
      const script = `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); console.log("ready")`;
      const child = spawn(join(base, "aider"), ["-e", script], { stdio: ["ignore", "pipe", "ignore"] });
      children.push(child);
      await new Promise((resolve) => child.stdout!.once("data", resolve));
      const monitor = new AgentMonitor();
      const mine = (await monitor.sample()).find((s) => s.pid === child.pid);
      assert.ok(mine);
      const control = new ProcessControl(monitor.sample, undefined, 1500);
      assert.equal((await control.stop({ id: mine.id, force: false })).running, true);
      assert.equal((await control.stop({ id: mine.id, force: true })).running, false);
      await assert.rejects(control.stop({ id: mine.id, force: true }), fails("process_missing"));
    });
  });
});

describe("messages to T3 Code threads", () => {
  let base: string;
  const state = { url: null, threads: [{ id: "thread:one%3A1" }] } as unknown as T3State;
  /** Replaces the t3 command by a script that notes what it gets. */
  async function fakeT3(name: string, body: string) {
    const home = join(base, name);
    await mkdir(join(home, "bin"), { recursive: true });
    const file = join(home, "bin", "t3");
    await writeFile(file, `#!/bin/sh\n${body}\n`);
    await chmod(file, 0o755);
    return home;
  }
  before(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), "fleet-t3-")));
  });
  after(() => rm(base, { recursive: true, force: true }));

  test("accepts only confirmed text for a possible thread", () => {
    const good = { threadId: "thread:one%3A1", text: "Hello", confirm: true };
    assert.deepEqual(parseMessageRequest(good), good);
    for (const [change, code] of [
      [{ confirm: false }, "confirmation_required"],
      [{ threadId: "--help" }, "invalid_thread"],
      [{ threadId: "a b" }, "invalid_thread"],
      [{ threadId: "" }, "invalid_thread"],
      [{ text: "  \n" }, "invalid_message"],
      [{ text: 5 }, "invalid_message"],
      [{ text: "x".repeat(20_001) }, "too_large"],
    ] as const)
      assert.throws(() => parseMessageRequest({ ...good, ...change }), fails(code));
  });

  test("passes the text through standard input only", async () => {
    const home = await fakeT3("ok", `printf '%s\\n' "$@" > "${base}/args"; cat > "${base}/text"`);
    const text = "--fresh $(id) `id`\nsecond line";
    await sendT3Message({ threadId: "thread:one%3A1", text }, state, home);
    assert.equal(await readFile(join(base, "text"), "utf8"), text);
    assert.deepEqual((await readFile(join(base, "args"), "utf8")).trim().split("\n"), [
      ...["thread", "send", "--base-dir", home, "--json", "thread:one%3A1", "-"],
    ]);
  });

  test("refuses threads that Fleet does not list, and explains failures", async (t) => {
    const log = t.mock.method(console, "error", () => {});
    const send = (home: string, threadId = "thread:one%3A1") =>
      sendT3Message({ threadId, text: "private words" }, state, home);
    await assert.rejects(send(base, "thread:two"), fails("thread_missing"));
    await assert.rejects(send(join(base, "none")), fails("t3_missing"));
    for (const [words, code] of [
      ["No running T3 Code server uses x.", "t3_unavailable"],
      ["Thread x is waiting on 2 questions. Answer them in T3 Code.", "t3_question"],
      ["Something about private words", "t3_failed"],
    ] as const) {
      const home = await fakeT3(code, `cat > /dev/null; echo "${words}" >&2; exit 1`);
      await assert.rejects(send(home), (error) => {
        assert.ok(!(error as Error).message.includes("private"));
        return fails(code)(error);
      });
    }
    assert.ok(!JSON.stringify(log.mock.calls.map((call) => call.arguments)).includes("private"));
  });
});

test("limits how many actions a client may take", () => {
  const limit = new RateLimit(2, 1000);
  limit.take("a", 0);
  limit.take("a", 500);
  limit.take("b", 500);
  assert.throws(() => limit.take("a", 900), fails("rate_limited"));
  limit.take("a", 1000);
  assert.throws(() => limit.take("a", 1400), fails("rate_limited"));
});
