import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { assess } from "../server/collectors/agents/health.ts";
import { conversationId, identifyAgent, redactCommand } from "../server/collectors/agents/identify.ts";
import { groupAgents, parseDuration, parseProcesses } from "../server/collectors/agents/processes.ts";
import { parseBattery, parseDisk, parseMemoryUsed } from "../server/collectors/telemetry.ts";
import { parseTmuxSessions } from "../server/collectors/tmux.ts";
import { shellQuote } from "../server/lib/exec.ts";
import { parseRange } from "../server/services/files/content.ts";
import { clampSize } from "../server/services/terminal.ts";
import { magicPacket } from "../server/services/wake.ts";
import { parsePing } from "../server/tailscale/network.ts";

describe("agents", () => {
  test("recognises agents by program, not by mention", () => {
    assert.equal(identifyAgent("claude --verbose")?.provider, "claude");
    assert.equal(identifyAgent("/opt/bin/codex app-server")?.provider, "codex");
    assert.equal(identifyAgent("/opt/bin/agy acp")?.provider, "antigravity");
    assert.equal(identifyAgent("/opt/t3/bin/t3 serve")?.provider, "t3");
    assert.equal(identifyAgent("/opt/t3/bin/t3 thread send --json x -"), null);
    assert.equal(identifyAgent("node /x/@anthropic-ai/claude-code/cli.js")?.provider, "claude");
    assert.equal(
      identifyAgent("/Applications/T3 Code (Beta).app/Contents/MacOS/T3 Code (Beta)")?.provider,
      "t3",
    );
    const bundle = (command: string) => identifyAgent(command)?.bundleId;
    assert.equal(
      bundle("/Applications/T3 Code (Beta).app/Contents/MacOS/T3 Code (Beta)"),
      "com.t3tools.t3code",
    );
    assert.equal(
      bundle("/Applications/Antigravity.app/Contents/MacOS/Antigravity"),
      "com.google.antigravity",
    );
    assert.equal(identifyAgent("/Applications/Cursor.app/Contents/MacOS/Cursor")?.name, "Cursor app");
    assert.equal(bundle("/opt/bin/t3 serve"), "com.t3tools.t3code");
    assert.equal(bundle("claude --verbose"), undefined);
    assert.equal(identifyAgent("/opt/bin/copilot")?.provider, "copilot");
    assert.equal(identifyAgent("/bin/zsh -c echo claude"), null);
    assert.equal(identifyAgent("vim codex.md"), null);
    for (const flag of ["-e", "-p", "--eval", "--print"])
      assert.equal(identifyAgent(`node --no-warnings ${flag} claude`), null, flag);
    assert.equal(identifyAgent("node /opt/bin/claude -p hello")?.provider, "claude");
  });

  test("reads the conversation from a command line only when it is certain", () => {
    const id = "11111111-2222-4333-8444-555555555555";
    assert.equal(conversationId(`claude --verbose --resume=${id} --model x`), id);
    assert.equal(conversationId(`claude --session-id ${id}`), id);
    assert.equal(conversationId(`claude --resume ${id} --fork-session`), undefined);
    assert.equal(conversationId("claude --resume"), undefined);
    assert.equal(conversationId(`claude -p "about ${id}"`), undefined);
  });

  test("folds helpers into their agent but keeps nested agents apart", () => {
    const rows = parseProcesses(
      [
        "1 0 Ss 0.0 10 10-00:00:00 0:01.00 /sbin/launchd",
        "10 1 S 1.0 100 01:00:00 0:10.00 /opt/t3",
        "11 10 S 1.0 100 01:00:00 0:10.00 /opt/t3 helper",
        "20 11 S 2.0 200 10:00 0:05.00 claude",
        "21 20 S 0.0 50 00:30 0:00.10 /bin/zsh -c npm test",
      ].join("\n"),
    );
    const groups = groupAgents(rows).map((g) => [g.root.pid, g.tree.map((r) => r.pid)]);
    assert.deepEqual(groups, [
      [10, [10, 11]],
      [20, [20, 21]],
    ]);
  });

  test("tells active, idle and stalled apart", () => {
    const sample = (cpu: string, tool: boolean) =>
      groupAgents(
        parseProcesses(
          `20 1 S 0.0 200 01:00:00 ${cpu} claude` +
            (tool ? "\n21 20 S 0.0 50 30:00 0:00.10 /bin/zsh -c sleep 9999" : ""),
        ),
      )[0]!;
    const minute = 60_000;
    for (const [tool, expected] of [
      [true, "stalled"],
      [false, "idle"],
    ] as const) {
      const first = assess(sample("0:01.00", tool), undefined, 0);
      assert.equal(first.health, "idle");
      const busy = assess(sample("0:05.00", tool), first.next, 10_000);
      assert.equal(busy.health, "active");
      assert.equal(busy.cpuPercent, 40);
      const quiet = assess(sample("0:05.00", tool), busy.next, 5 * minute);
      assert.equal(quiet.health, "idle");
      assert.equal(assess(sample("0:05.00", tool), quiet.next, 11 * minute).health, expected);
    }
  });

  test("removes credentials from command lines", () => {
    const command =
      "x --api-key abc123 --token=def456 GITHUB_TOKEN=ghi789 -H 'Bearer jkl012' " +
      "sk-ant-mno345678 https://me:pqr678@host --model opus";
    const redacted = redactCommand(command);
    assert.doesNotMatch(redacted, /abc123|def456|ghi789|jkl012|mno345|pqr678/);
    assert.match(redacted, /--model opus/);
  });

  test("handles huge command lines at once, without showing half a password", () => {
    const started = performance.now();
    redactCommand("claude " + "a".repeat(500_000));
    assert.ok(performance.now() - started < 1000);
    // Everything before the address disappears, so that its cut end would be visible.
    const secret = "x --token=" + "t".repeat(3960) + " https://me:pqr678";
    assert.doesNotMatch(redactCommand(secret + "z".repeat(500) + "@host"), /pqr678/);
  });

  test("parses ps durations", () => {
    assert.equal(parseDuration("01:05"), 65);
    assert.equal(parseDuration("2-03:04:05"), 183845);
    assert.equal(parseDuration("1:02.50"), 62.5);
  });
});

describe("parsers", () => {
  test("telemetry", () => {
    const vm =
      "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages wired down: 10.\n" +
      "Pages purgeable: 5.\nAnonymous pages: 25.\nPages occupied by compressor: 3.\n";
    assert.equal(parseMemoryUsed(vm), 33 * 16384);
    const df =
      "Filesystem 1024-blocks Used Available Capacity iused ifree %iused Mounted on\n" +
      "/dev/disk3s5 1000 200 700 23% 1 2 0% /System/Volumes/Data\n";
    assert.deepEqual(parseDisk(df), { total: 1000 * 1024, used: 300 * 1024 });
    assert.deepEqual(parseBattery("Now drawing from 'AC Power'\n"), { percent: null, charging: null });
    assert.deepEqual(parseBattery("-InternalBattery-0 80%; discharging; 3:00"), {
      percent: 80,
      charging: false,
    });
    assert.deepEqual(parseBattery("-InternalBattery-0 80%; charging; 1:00"), { percent: 80, charging: true });
  });

  test("ping, tmux and ranges", () => {
    assert.equal(
      parsePing(
        "pong from a (100.64.0.1) via DERP(x) in 1.5s\npong from a (100.64.0.1) via 10.0.0.1:1 in 12ms\n",
      ),
      12,
    );
    assert.equal(parsePing("ping timed out"), null);
    assert.deepEqual(parseTmuxSessions("2 1 0 my work\n"), [
      { name: "my work", windows: 2, attached: true, createdAt: "1970-01-01T00:00:00.000Z" },
    ]);
    assert.deepEqual(parseTmuxSessions("1 0 99999999999999 broken\n"), []);
    assert.deepEqual(parseRange("bytes=-3", 10), { start: 7, end: 9 });
    assert.equal(parseRange("bytes=5-2", 10), "invalid");
    assert.equal(parseRange(undefined, 10), null);
  });

  test("terminal sizes from untrusted messages", () => {
    assert.equal(clampSize("91", 80), 91);
    assert.equal(clampSize(1e9, 80), 1000);
    // Number() throws on the last two.
    for (const bad of [
      null,
      undefined,
      "x",
      0,
      -1,
      NaN,
      [90],
      { valueOf: 1, toString: 1 },
      JSON.parse('{"toString":1}'),
    ]) {
      assert.equal(clampSize(bad, 80), 80);
    }
  });

  test("shell quoting and wake packets", () => {
    assert.equal(shellQuote("it's $HOME"), `'it'\\''s $HOME'`);
    const packet = magicPacket("aa:bb:cc:dd:ee:ff");
    assert.equal(packet.length, 102);
    assert.equal(packet.subarray(96).toString("hex"), "aabbccddeeff");
  });
});
