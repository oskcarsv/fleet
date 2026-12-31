import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, mock, test } from "node:test";
import type { FleetDevice } from "../shared/types.ts";

const base = await mkdtemp(join(tmpdir(), "fleet-local-"));
process.env.FLEET_CONFIG = join(base, "settings", "config.json");
const { addMac, normalizeMac, ownMacs } = await import("../server/lib/mac-address.ts");
const { loadSettings, parseSettings, rememberMac, updateSettings } =
  await import("../server/lib/settings.ts");
const { lanAddress } = await import("../server/tailscale/network.ts");
const { wake } = await import("../server/services/wake.ts");
const { takeClipboard } = await import("../server/services/pasteboard.ts");
const { SharedClipboard } = await import("../server/services/shared-clipboard.ts");
const { TrafficMonitor, rate, trafficPath } = await import("../server/collectors/traffic.ts");
after(() => rm(base, { recursive: true, force: true }));

// Locally administered example addresses, which belong to no real device.
const MAC = "02:00:00:00:00:01";
const OTHER = "02:00:00:00:00:02";

describe("local settings", () => {
  test("normalizes addresses and rejects broadcast ones", () => {
    assert.equal(normalizeMac("2:0:0:0:0:1"), MAC);
    assert.equal(normalizeMac("02-00-00-00-00-01"), MAC);
    for (const bad of [
      "ff:ff:ff:ff:ff:ff",
      "00:00:00:00:00:00",
      "01:00:5e:00:00:01",
      "2:0:0:0:1",
      "x",
      null,
      5,
    ]) {
      assert.equal(normalizeMac(bad), null);
    }
  });

  test("tolerates missing or broken files", () => {
    const empty = { clipboardSync: false, macs: {} };
    assert.deepEqual(loadSettings(), empty);
    for (const text of ["", "null", "[]", "{", '{"macs":{"macbook-air":["x"],"other":["2:0:0:0:0:1"]}}']) {
      assert.deepEqual(parseSettings(text), empty);
    }
    assert.deepEqual(parseSettings(`{"clipboardSync":true,"macs":{"macbook-air":"${MAC}"}}`), {
      clipboardSync: true,
      macs: { "macbook-air": [MAC] },
    });
  });

  test("saves privately and keeps the newest addresses", async () => {
    rememberMac("macbook-air", MAC);
    rememberMac("macbook-air", OTHER);
    rememberMac("macbook-air", MAC);
    rememberMac("macbook-air", "nonsense");
    updateSettings((settings) => void (settings.clipboardSync = true));
    assert.deepEqual(loadSettings(), { clipboardSync: true, macs: { "macbook-air": [OTHER, MAC] } });
    assert.equal((await stat(process.env.FLEET_CONFIG!)).mode & 0o777, 0o600);
    assert.deepEqual(await readdir(join(base, "settings")), ["config.json"]);
    await writeFile(process.env.FLEET_CONFIG!, "{}");
    assert.equal(await readFile(process.env.FLEET_CONFIG!, "utf8"), "{}");
  });

  test("goes on when the settings can be neither saved nor cleaned up", async () => {
    const folder = join(base, "settings");
    await rename(folder, folder + "-kept");
    await writeFile(folder, "a file where the folder should be");
    const log = mock.method(console, "error", () => {});
    try {
      updateSettings((settings) => void (settings.clipboardSync = true));
      assert.equal(log.mock.callCount(), 1);
    } finally {
      log.mock.restore();
      await rm(folder);
      await rename(folder + "-kept", folder);
    }
  });

  test("never forgets a hardware address to make room for a learned one", () => {
    const hardware = "00:00:00:00:00:10";
    const temporary = (n: number) => `02:00:00:00:00:0${n}`;
    let known = [temporary(1), hardware];
    for (let n = 2; n <= 9; n++) known = addMac(known, temporary(n));
    assert.deepEqual(known, [temporary(9), temporary(8), temporary(7), hardware]);
    assert.deepEqual(addMac(known, hardware), known);
    const full = [1, 2, 3, 4].map((n) => `00:00:00:00:00:1${n}`);
    assert.deepEqual(addMac(full, temporary(1)), full);
    assert.deepEqual(addMac(full, hardware), full);
  });

  test("reads this Mac's own addresses", () => {
    const entry = {
      address: "192.0.2.1",
      netmask: "",
      family: "IPv4",
      mac: MAC,
      internal: false,
      cidr: null,
    } as const;
    assert.deepEqual(
      ownMacs({ en0: [entry], utun3: [{ ...entry, mac: OTHER }], lo0: [{ ...entry, internal: true }] }),
      [MAC],
    );
  });

  test("looks up neighbours on private networks only", () => {
    assert.equal(lanAddress("192.168.1.2:41641"), "192.168.1.2");
    for (const other of ["203.0.113.5:41641", "172.32.0.1:1", "[fe80::1]:41641", "", undefined]) {
      assert.equal(lanAddress(other), null);
    }
  });
});

describe("wake", () => {
  const device = { id: "macbook-air", name: "MacBook Air", isHost: false, online: false } as FleetDevice;
  const attempt = async (over: Partial<FleetDevice>, macs: string[], code: number | null) => {
    const sent: string[][] = [];
    const message = await wake(
      { ...device, ...over },
      macs,
      async (list) => void sent.push(list),
      async () => {
        if (code === null) throw new Error("no SSH");
        return { code, stdout: "", stderr: "" };
      },
    ).catch((error: { code: string }) => error.code);
    return { sent, message };
  };

  test("sends the packet to a sleeping Mac, also when it still looks online", async () => {
    for (const online of [false, true]) {
      const { sent, message } = await attempt({ online }, [MAC, OTHER], null);
      assert.deepEqual(sent, [[MAC, OTHER]]);
      assert.match(message, /^Wake packet sent/);
    }
  });

  test("turns on the display of a Mac that answers, and says when nothing is known", async () => {
    assert.match((await attempt({ online: true }, [], 0)).message, /display woken/);
    assert.equal((await attempt({ online: true }, [], null)).message, "mac_unknown");
    assert.equal((await attempt({}, [], null)).message, "mac_unknown");
    const host = await attempt({ isHost: true, online: true }, [MAC], 0);
    assert.deepEqual(host.sent, []);
  });

  test("still wakes a Mac that answers when the network refuses the packet", async () => {
    const refuse = async () => {
      throw new Error("no network");
    };
    const answer = (code: number) => async () => ({ code, stdout: "", stderr: "" });
    const online = { ...device, online: true };
    assert.match(await wake(online, [MAC], refuse, answer(0)), /display woken/);
    await assert.rejects(wake(online, [MAC], refuse, answer(1)), /no network/);
  });
});

describe("clipboard reading", () => {
  const board = (types: { change: string; concealed: boolean }[], text = "text") => {
    let reads = 0;
    return {
      reads: () => reads,
      inspect: async () => (types.length > 1 ? types.shift()! : types[0]!),
      read: async () => (reads++, text),
      write: async () => {},
    };
  };

  test("does not even read concealed text unless asked to", async () => {
    const secret = board([{ change: "1", concealed: true }]);
    assert.deepEqual(await takeClipboard(secret, false), { text: null, concealed: true });
    assert.equal(secret.reads(), 0);
    assert.deepEqual(await takeClipboard(secret, true), { text: "text", concealed: true });
  });

  test("starts over when something private is copied in between", async () => {
    const changing = board([
      { change: "1", concealed: false },
      { change: "2", concealed: true },
    ]);
    assert.deepEqual(await takeClipboard(changing, false), { text: null, concealed: true });
    assert.deepEqual(await takeClipboard(board([{ change: "1", concealed: false }], ""), false), {
      text: null,
      concealed: false,
    });
  });
});

describe("clipboard sync", () => {
  test("never reads or shares a private item, also when it arrives while reading", async () => {
    const board = { text: "", concealed: false, change: 0 };
    let replace = false;
    const read: string[] = [];
    const shared = new SharedClipboard(
      {
        read: async () => {
          const { text } = board;
          read.push(text);
          if (replace) Object.assign(board, { text: "secret", concealed: true, change: board.change + 1 });
          replace = false;
          return text;
        },
        write: async () => {},
        inspect: async () => ({ change: String(board.change), concealed: board.concealed }),
      },
      () => {},
    );
    await shared.setSync(true);
    Object.assign(board, { text: "gone again", change: 1 });
    replace = true;
    await shared.poll("Mac mini");
    await shared.poll("Mac mini");
    assert.equal(shared.state.items.length, 0);
    Object.assign(board, { text: "public", concealed: false, change: 5 });
    await shared.poll("Mac mini");
    await shared.poll("Mac mini");
    assert.deepEqual(
      shared.state.items.map((item) => item.text),
      ["public"],
    );
    assert.deepEqual(read, ["gone again", "public"], "private text is never read");
  });

  test("the latest switch wins while an earlier one is still waiting", async () => {
    let answer = (_: { change: string; concealed: boolean }) => {};
    const shared = new SharedClipboard(
      {
        read: async () => "text",
        write: async () => {},
        inspect: () => new Promise((resolve) => (answer = resolve)),
      },
      () => {},
    );
    const on = shared.setSync(true);
    assert.equal(await shared.setSync(false), true);
    answer({ change: "1", concealed: false });
    assert.equal(await on, false);
    assert.equal(shared.state.macSyncEnabled, false);
  });

  /** A pasteboard that works, and what the history holds. */
  function working() {
    const board = { text: "", change: 0 };
    const copy = (text: string) => void Object.assign(board, { text, change: board.change + 1 });
    let reading = async () => {};
    const shared = new SharedClipboard(
      {
        read: async () => {
          const { text } = board;
          await reading();
          return text;
        },
        write: async (text) => copy(text),
        inspect: async () => ({ change: String(board.change), concealed: false }),
      },
      () => {},
    );
    return {
      shared,
      copy,
      whileReading: (task: () => Promise<void>) => (reading = task),
      texts: () => shared.state.items.map((item) => item.text),
    };
  }

  test("shows a text that is copied again after the history was cleared", async () => {
    const { shared, copy, texts } = working();
    await shared.setSync(true);
    copy("same");
    await shared.poll("Mac mini");
    shared.clear();
    await shared.poll("Mac mini");
    assert.deepEqual(texts(), []);
    copy("same");
    await shared.poll("Mac mini");
    assert.deepEqual(texts(), ["same"]);
    // What Fleet writes itself does not come back.
    await shared.set("mine", "iPhone");
    shared.clear();
    await shared.poll("Mac mini");
    assert.deepEqual(texts(), []);
  });

  test("keeps private what was copied while sync was off, also when a reading is under way", async () => {
    const { shared, copy, whileReading, texts } = working();
    await shared.setSync(true);
    copy("copied while off");
    whileReading(async () => {
      whileReading(async () => {});
      await shared.setSync(false);
      await shared.setSync(true);
    });
    await shared.poll("Mac mini");
    await shared.poll("Mac mini");
    assert.deepEqual(texts(), []);
  });

  test("limits the size of the whole history, but keeps the newest text", async () => {
    const { shared, texts } = working();
    for (const letter of "abcdef") await shared.set(letter.repeat(700_000), "iPhone");
    assert.deepEqual(
      texts().map((text) => text[0]),
      ["f", "e"],
    );
    await shared.set("\u0001".repeat(1_000_000), "iPhone"); // Six times as long once it is sent.
    assert.equal(texts().length, 1);
  });
});

describe("traffic", () => {
  const peer = (over: object) => ({
    DNSName: "your-macbook-air.tailnet.ts.net.",
    HostName: "x",
    OS: "macOS",
    UserID: 1,
    Online: true,
    Active: true,
    TailscaleIPs: ["100.64.0.2"],
    CurAddr: "192.0.2.7:41641",
    Relay: "abc",
    RxBytes: 0,
    TxBytes: 0,
    ...over,
  });
  const status = (over: object = {}) => ({
    BackendState: "Running",
    Self: {
      DNSName: "your-mac-mini.tailnet.ts.net.",
      OS: "macOS",
      UserID: 1,
      Online: true,
      TailscaleIPs: ["100.64.0.1"],
    },
    Peer: { key: peer(over) },
  });

  test("tells direct, relayed and idle connections apart", () => {
    assert.equal(trafficPath(peer({})), "direct");
    assert.equal(trafficPath(peer({ CurAddr: "" })), "relay");
    assert.equal(trafficPath(peer({ CurAddr: "", Relay: "", PeerRelay: "192.0.2.9:1:vni:1" })), "relay");
    // Tailscale names the home region of an idle device too.
    assert.equal(trafficPath(peer({ CurAddr: "", Active: false })), null);
  });

  test("computes rates from counter differences", () => {
    const at = Date.parse("2026-01-01T00:00:00Z");
    const before = { at, sent: 1000, received: 500 };
    assert.deepEqual(rate(before, { at: at + 2000, sent: 5000, received: 500 }), {
      at: "2026-01-01T00:00:02.000Z",
      sent: 2000,
      received: 0,
    });
    assert.equal(rate(undefined, before), null);
    assert.equal(rate(before, before), null);
    assert.equal(rate(before, { at: at + 2000, sent: 0, received: 500 }), null, "restarted");
    assert.equal(rate(before, { at: at + 60_000, sent: 5000, received: 500 }), null, "long pause");
  });

  test("keeps a short history without addresses or host names", () => {
    const monitor = new TrafficMonitor();
    let state = monitor.record(status(), 0);
    const air = () => state.devices.find((d) => d.id === "macbook-air")!;
    assert.equal(air().sentPerSecond, null);
    for (let i = 1; i <= 60; i++)
      state = monitor.record(status({ TxBytes: i * 3000, RxBytes: i * 300 }), i * 3000);
    assert.equal(air().history.length, 40);
    assert.equal(air().sentPerSecond, 1000);
    assert.equal(air().receivedPerSecond, 100);
    assert.equal(air().sentBytes, 180_000);
    state = monitor.record(status({ TxBytes: 999_999 }), 180_001);
    assert.equal(air().history.length, 40, "a request right after another adds nothing");
    assert.deepEqual(
      state.devices.map((d) => [d.id, d.online]),
      [
        ["mac-mini", true],
        ["macbook-air", true],
        ["ipad-air", false],
        ["iphone", false],
      ],
    );
    assert.doesNotMatch(JSON.stringify(state), /ts\.net|\d+\.\d+\.\d+\.\d+|abc/);
    state = monitor.record(status({ TxBytes: 10 }), 183_000);
    assert.deepEqual([air().sentPerSecond, air().history.length], [null, 40], "counters restarted");
    state = monitor.record(status({ Online: false }), 186_000);
    assert.deepEqual([air().path, air().history], [null, []]);
    state = monitor.record(status({ TxBytes: 5000 }), 186_200);
    assert.deepEqual([air().sentPerSecond, air().history], [null, []], "a pause leaves no baseline");
  });

  test("is empty when Tailscale does not answer", () => {
    const monitor = new TrafficMonitor();
    monitor.record(status(), 0);
    for (const bad of [null, {}, { BackendState: "Stopped" }]) {
      assert.deepEqual(monitor.record(bad), { available: false, devices: [] });
    }
  });
});
