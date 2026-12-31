import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type {
  CodingAgentSession,
  ServerEvent,
  SystemTelemetry,
  T3Thread,
  TrustState,
} from "../shared/types.ts";
import { findBrowser, openPage, type Page } from "./support/browser.ts";
import { serveFakeFleet } from "./support/fake-fleet.ts";

const known = { id: "n1", name: "iphone", os: "iOS" };
const waiting = {
  login: "guest@example.com",
  tagged: false,
  tailnet: "tailnet.ts.net",
  address: "100.64.0.20",
};
const trust: TrustState = {
  mode: "owner",
  thisDevice: "n1",
  pending: [
    ...[{ ...known, ...waiting, id: "n2", firstSeen: "2026-01-01T00:00:00Z", warning: "same-name" as const }],
  ],
  approved: [],
  owned: [{ ...known, address: "100.64.0.9", online: true }],
};
const browser = findBrowser();
const CMD = "ffe9";
const SECRET = "made-up-password";
/** DevTools modifier bit of ⌘. */
const META = 4;

const agent = {
  cpuPercent: 0,
  memMb: 1,
  uptimeSeconds: 1,
  health: "active",
  command: "x",
  pid: 1,
} as const;
const agents: CodingAgentSession[] = [
  { ...agent, id: "1", name: "T3 Code server", provider: "t3", bundleId: "installed" },
  { ...agent, id: "2", name: "Antigravity app", provider: "antigravity", bundleId: "missing" },
  { ...agent, id: "3", name: "T3 Code app", provider: "t3", bundleId: "missing" },
  { ...agent, id: "4", name: "Claude Code", provider: "claude" },
];
const threads: T3Thread[] = [
  {
    ...{ id: "thread:1", title: "Fix the build", project: "demo", status: "running", provider: "claude" },
    ...{ lastActiveAt: new Date().toISOString(), url: null },
  },
];
const telemetry: SystemTelemetry = {
  ...{ deviceId: "mac-mini", collectedAt: new Date().toISOString(), cpuPercent: 12.5 },
  ...{ memoryUsedBytes: 8, memoryTotalBytes: 16, diskUsedBytes: 1, diskTotalBytes: 4 },
  ...{ uptimeSeconds: 7200, batteryPercent: null, batteryCharging: null, topProcesses: [] },
};

describe("in a browser", { skip: !browser && "No headless Chromium found" }, () => {
  let out: string, page: Page, close: () => Promise<void>;
  let fleet: Awaited<ReturnType<typeof serveFakeFleet>>;
  /** What the server answers to a message, when a test holds it back. */
  let delivery: Promise<unknown> | undefined;
  let cursorRuns = false;
  const cursor = () => page.run<string>(`getComputedStyle(document.querySelector(".screen canvas")).cursor`);
  /** Moves over the middle of the picture. */
  async function hover() {
    const [x, y] = await page.run<[number, number]>(`(() => {
      const r = document.querySelector(".screen canvas").getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    })()`);
    await page.mouse("mouseMoved", x - 20, y);
    await page.mouse("mouseMoved", x, y);
    return [x, y] as const;
  }
  async function shortcut(key: string) {
    const code = "Key" + key.toUpperCase();
    await page.key("rawKeyDown", "Meta", "MetaLeft", META);
    await page.key("rawKeyDown", key, code, META);
    await page.key("keyUp", key, code, META);
    await page.key("keyUp", "Meta", "MetaLeft");
  }
  const received = async (expected: string[]) => {
    for (let i = 0; i < 40 && fleet.screen.keys.length < expected.length; i++)
      await new Promise((resolve) => setTimeout(resolve, 25));
    assert.deepEqual(fleet.screen.keys.splice(0), expected);
  };

  /** Connects and signs in, after checking that the dialog came up empty. */
  async function signIn(button: string) {
    const before = fleet.screen.signIns;
    await submitSignIn(button);
    await page.until(`document.querySelector(".tools")`);
    assert.equal(fleet.screen.signIns, before + 1);
  }
  async function submitSignIn(button: string) {
    const before = fleet.screen.signIns;
    await page.click(button);
    await page.until(`document.querySelector("dialog input[type=password]")`);
    assert.equal(fleet.screen.signIns, before);
    assert.deepEqual(
      await page.run(
        `[...document.querySelectorAll("dialog input")].map((i) => [i.name, i.value, i.autocomplete])`,
      ),
      [
        ["username", "", "off"],
        ["password", "", "new-password"],
      ],
    );
    for (const [name, text] of [
      ["username", "someone"],
      ["password", SECRET],
    ] as const) {
      await page.run(`document.querySelector("dialog input[name=${name}]").focus()`);
      await page.send("Input.insertText", { text });
    }
    await page.click("Sign in");
  }
  async function requested(part: string) {
    for (let i = 0; i < 40 && !fleet.requests.some((request) => request.includes(part)); i++)
      await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(
      fleet.requests.some((request) => request.includes(part)),
      part,
    );
  }

  before(async () => {
    out = await mkdtemp(join(tmpdir(), "fleet-client-"));
    const client = fileURLToPath(new URL("../client", import.meta.url));
    const build = spawnSync("npx", ["vite", "build", "--outDir", out, "--logLevel", "error"], {
      cwd: client,
      encoding: "utf8",
    });
    assert.equal(build.status, 0, build.stderr);
    const events: ServerEvent[] = [
      { type: "clipboard", clipboard: { items: [], macSyncEnabled: false } },
      { type: "agents", agents },
      { type: "t3", t3: { url: null, threads } },
      { type: "telemetry", telemetry },
      { type: "telemetry-error", deviceId: "macbook-air", code: "ssh_unreachable", message: "No" },
    ];
    fleet = await serveFakeFleet(out, events, {
      appIcon: async (id) => {
        if (id !== "installed") throw new Error("Not installed");
        return readFile(join(client, "public/fleet-192.png"));
      },
      answers: {
        "/api/apps": () => [
          { bundleId: "installed", name: "T3 Code (Beta)", provider: "t3", running: true },
          { bundleId: "missing", name: "Cursor", provider: "cursor", running: cursorRuns },
        ],
        "/api/agents/stop": (body) => ({ ok: true, running: !JSON.parse(body).force }),
        "/api/t3/message": () => delivery,
        "/api/trust": () => trust,
        "/api/trust/approve": (body) => {
          const { id, code } = JSON.parse(body) as { id: string; code: string };
          if (code !== "ABC-234") return new Error("This is not the code");
          const { login, os, name } = trust.pending.find((device) => device.id === id)!;
          const approvedAt = "2026-01-01T00:00:00Z";
          trust.pending = [];
          trust.approved = [{ id, name, os, login, approvedAt, approvedBy: "iphone", active: true }];
          return { ok: true };
        },
        "/api/trust/revoke": () => ((trust.approved = []), { ok: true }),
        "/api/trust/mode": (body) => ((trust.mode = JSON.parse(body).mode), { ok: true }),
      },
    });
    ({ page, close } = await openPage(browser!));
    await page.send("Page.navigate", { url: fleet.url + "#screen" });
    await signIn("Connect");
    await page.until(`document.querySelector(".screen canvas")`);
    await page.until(`document.querySelector(".tools")`);
  });
  after(async () => {
    await close?.();
    await fleet?.close();
    await rm(out, { recursive: true, force: true });
  });

  test("always shows a pointer over the picture, in control and watching", async () => {
    for (const mode of ["In control", "Watching"]) {
      await page.until(`document.querySelector(".tools").textContent.includes("${mode}")`);
      await hover();
      for (const shape of ["none", "transparent", "visible", "none"] as const) {
        fleet.screen.drawPointer(shape);
        const local = shape !== "visible";
        await page.until(
          `(getComputedStyle(document.querySelector(".screen canvas")).cursor === "default") === ${local}`,
        );
        assert.match(await cursor(), local ? /^default$/ : /^url\("data:image\/png/, `${mode}, ${shape}`);
      }
      await page.click(mode === "Watching" ? "Take control" : "Watch only");
    }
  });

  test("sends the shortcuts that reach the page to the Mac and prevents their default", async () => {
    await page.run(`{
      const prevent = Event.prototype.preventDefault;
      window.prevented = [];
      Event.prototype.preventDefault = function () {
        prevent.call(this);
        if (this.type === "keydown" && this.key !== "Meta") prevented.push(this.key);
      };
    }`);
    fleet.screen.keys.length = 0;
    for (const key of ["w", "t", "z", "c"]) {
      const code = key.charCodeAt(0).toString(16);
      await shortcut(key);
      await received(["+" + CMD, "+" + code, "-" + code, "-" + CMD]);
    }
    assert.deepEqual(await page.run("prevented"), ["w", "t", "z", "c"]);
  });

  test("hovering gives the keys to the Mac, but not while typing in Fleet", async () => {
    await page.run("document.activeElement.blur()");
    await hover();
    await page.key("rawKeyDown", "a", "KeyA");
    await page.key("keyUp", "a", "KeyA");
    await received(["+61", "-61"]);

    await page.click("More");
    await hover();
    await shortcut("w");
    assert.equal(await page.run(`document.activeElement === document.querySelector(".find input")`), true);
    await page.click("Less");
    await page.key("rawKeyDown", "b", "KeyB");
    await page.key("keyUp", "b", "KeyB");
    await received(["+62", "-62"]);
  });

  test("keeps Shift down with ⌘, in both orders", async () => {
    const SHIFT = 8;
    for (const [first, second] of [
      [
        ["Meta", META],
        ["Shift", SHIFT],
      ],
      [
        ["Shift", SHIFT],
        ["Meta", META],
      ],
    ] as const) {
      await page.key("rawKeyDown", first[0], first[0] + "Left", first[1]);
      await page.key("rawKeyDown", second[0], second[0] + "Left", META | SHIFT);
      await page.key("rawKeyDown", "z", "KeyZ", META | SHIFT);
      await page.key("keyUp", second[0], second[0] + "Left", first[1]);
      await page.key("keyUp", first[0], first[0] + "Left");
      const code = { Meta: CMD, Shift: "ffe1" };
      const [a, b] = [code[first[0]], code[second[0]]];
      await received(["+" + a, "+" + b, "+7a", "-7a", "-" + b, "-" + a]);
    }
  });

  test("presses Caps Lock once", async () => {
    await page.key("rawKeyDown", "CapsLock", "CapsLock");
    await page.run("document.activeElement.blur()");
    await received(["+ffe5", "-ffe5"]);
    await hover();
  });

  test("lets go of keys whose release got lost", async () => {
    await page.key("rawKeyDown", "Meta", "MetaLeft", META);
    await received(["+" + CMD]);
    await hover(); // Without ⌘: macOS kept the release, as after ⌘Tab.
    await received(["-" + CMD]);
    await page.key("rawKeyDown", "Shift", "ShiftLeft", 8);
    await page.run("document.activeElement.blur()");
    await received(["+ffe1", "-ffe1"]);
    await hover();
  });

  test("asks for the keyboard in full screen and lets go of both together", async () => {
    // Replaced: only a real window shows which shortcuts the browser gives up.
    await page.run(`{
      window.locks = [];
      navigator.keyboard.lock = async () => void locks.push("lock");
      navigator.keyboard.unlock = () => void locks.push("unlock");
    }`);
    for (const release of [
      () => page.click("Release keyboard"),
      () => page.run("document.exitFullscreen()"),
      async () => {
        await page.click("Controls");
        await page.click("Watch only");
      },
    ]) {
      await page.click("Capture keyboard");
      await page.until(`document.querySelector(".remote.captured")`);
      assert.equal(await page.run("!!document.fullscreenElement"), true);
      await release();
      await page.until(`!document.querySelector(".remote.captured") && !document.fullscreenElement`);
      assert.deepEqual(await page.run("locks.splice(0)"), ["lock", "unlock"]);
    }
    await page.click("Take control");
  });

  test("asks before the tab closes only while in control", async () => {
    const asks = () => page.run(`!dispatchEvent(new Event("beforeunload", { cancelable: true }))`);
    assert.equal(await asks(), true);
    await page.click("Watch only");
    await page.until(`document.querySelector(".watching")`);
    assert.equal(await asks(), false);
  });

  test("asks for the credentials on every connection and keeps none", async () => {
    await page.click("Disconnect");
    await signIn("Reconnect");
    fleet.screen.drop(); // Not asked for, like an app switch on iOS.
    await signIn("Reconnect");
    await page.click("Files");
    await page.until(`document.querySelector("h1").textContent === "Files"`);
    await page.click("Screen");
    await signIn("Connect");
    await page.click("Device: Mac mini, Online");
    await page.click("MacBook Air Online");
    await signIn("Connect");
    await page.click("Device: MacBook Air, Online");
    await page.click("Mac mini Online");
    await signIn("Connect");
    await page.run(`dispatchEvent(new Event("pagehide"))`);
    await signIn("Reconnect");
    const stored = await page.run<string>(`(async () => JSON.stringify([
      { ...localStorage }, { ...sessionStorage }, document.cookie, history.state, location.href,
      await indexedDB.databases(), await caches.keys(), document.documentElement.outerHTML,
    ]))()`);
    assert.ok(!stored.includes(SECRET));
    assert.ok(!fleet.requests.some((request) => request.includes(SECRET)));
    await page.click("Disconnect");
  });

  test("signs in only the way Apple does", async () => {
    const before = fleet.screen.signIns;
    for (const method of [1, 2]) {
      // A fresh page of the section, without the warning of the last round.
      await page.click("Files");
      await page.until(`document.querySelector("h1").textContent === "Files"`);
      await page.click("Screen");
      fleet.screen.method = method;
      await page.click("Connect");
      await page.until(`document.querySelector(".connect .warn")?.textContent.includes("safe way")`);
      assert.equal(await page.run(`!!document.querySelector("dialog, .tools")`), false);
    }
    fleet.screen.method = 30;
    assert.equal(fleet.screen.signIns, before);
  });

  test("believes neither the Mac's words nor its silence", async () => {
    fleet.screen.answer = { refuse: "Connected" };
    await submitSignIn("Reconnect");
    await page.until(`document.querySelector(".connect .warn")?.textContent === "Connected"`);
    assert.equal(await page.run(`!!document.querySelector(".tools")`), false);

    fleet.screen.answer = "silence";
    await page.run(`{
      const real = window.setTimeout;
      window.setTimeout = (run, ms, ...rest) => real(run, ms === 20000 ? 100 : ms, ...rest);
    }`);
    await submitSignIn("Reconnect");
    await page.until(`document.querySelector(".connect .warn")?.textContent.includes("in time")`);
    fleet.screen.answer = "accept";
    // A Mac that never asks for a sign-in.
    fleet.screen.stuck = true;
    const connections = () => fleet.requests.filter((request) => request.startsWith("/ws/vnc")).length;
    const before = connections();
    await page.click("Reconnect");
    for (let i = 0; i < 40 && connections() === before; i++)
      await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(connections(), before + 1);
    await page.until(`document.querySelector(".connect .warn")?.textContent.includes("in time")`);
    fleet.screen.stuck = false;
    await signIn("Reconnect");
    await page.click("Disconnect");
  });

  test("keeps the selected device in every section and after a reload", async () => {
    const selected = () => page.run<string>(`document.querySelector("header .device-menu").textContent`);
    const place = () =>
      page.run(`JSON.stringify(document.querySelector("header .device-menu").getBoundingClientRect())`);
    await page.click("Terminal");
    await page.click("Device: Mac mini, Online");
    await page.click("MacBook Air Online");
    const places = new Set();
    for (const section of ["Fleet", "Files", "Agents", "Screen", "Terminal"]) {
      await page.click(section);
      await page.until(`document.querySelector("h1").textContent === "${section}"`);
      assert.equal(await selected(), "MacBook Air", section);
      places.add(await place());
    }
    assert.equal(places.size, 1);
    // Going back to a link that named a device does not select it again.
    await page.run(`location.hash = "#terminal/mac-mini/%2Fdemo"`);
    await requested("folder=%2Fdemo");
    assert.equal(await selected(), "Mac mini");
    await page.click("Files");
    await page.click("Device: Mac mini, Online");
    await page.click("MacBook Air Online");
    await page.run("history.back()");
    await page.until(`document.querySelector("h1").textContent === "Terminal"`);
    assert.equal(await selected(), "MacBook Air");
    await requested("/api/tmux?device=macbook-air");
    await page.reload();
    await page.until(`document.querySelector("header .device-menu")?.ariaLabel?.includes("Online")`);
    assert.equal(await selected(), "MacBook Air");
    await page.run(`localStorage.fleetDevice = "gone"`);
    await page.reload();
    await page.until(`document.querySelector("header .device-menu")?.textContent === "Mac mini"`);
  });

  test("shows the app's icon, else the logo, else a plain sign", async () => {
    await page.click("Agents");
    const icons = `[...document.querySelector(".apps ~ section").parentElement.querySelectorAll(".apps ~ section .provider")].map((e) => {
      const image = e.querySelector("img");
      if (image) return image.naturalWidth > 0 ? "app" : "loading";
      return e.querySelector("svg[fill=none]") ? "sign" : "logo";
    })`;
    await page.until(`document.querySelector(".work-row") && !${icons}.includes("loading")`);
    assert.deepEqual(await page.run(icons), ["app", "logo", "sign", "logo"]);
    await page.click("Terminal");
  });

  const posted = (path: string) =>
    fleet.requests.filter((r) => r.startsWith(path + " ")).map((r) => JSON.parse(r.slice(path.length + 1)));
  const disabled = (name: string) =>
    page.run<boolean>(
      `[...document.querySelectorAll("dialog button")].find((b) => b.textContent === "${name}").disabled`,
    );

  test("opens and quits apps only after a confirmation, T3 Code after two", async () => {
    await page.click("Agents");
    await page.click("Open Cursor");
    await page.click("Cancel");
    assert.equal(posted("/api/apps").length, 0);
    await page.click("Open Cursor");
    await page.click("Open app");
    await requested("/api/apps {");
    assert.deepEqual(posted("/api/apps"), [{ bundleId: "missing", action: "open", confirm: true }]);
    await page.until(`!document.querySelector("dialog, .work-row button:disabled")`);
    await page.click("Quit T3 Code (Beta)");
    await page.until(`document.querySelector("dialog input[type=checkbox]")`);
    assert.equal(await disabled("Quit app"), true);
    await page.run(`document.querySelector("dialog input[type=checkbox]").click()`);
    await page.click("Quit app");
    await page.until(`!document.querySelector("dialog")`);
    const quit = { bundleId: "installed", action: "quit", confirm: true, stopThreads: true };
    assert.deepEqual(posted("/api/apps").at(-1), quit);
  });

  test("stops a process, and offers force only when it goes on", async () => {
    await page.click("Stop Claude Code");
    await page.until(`document.querySelector("dialog")`);
    assert.equal(await page.run(`document.querySelector("dialog").textContent.includes("Force")`), false);
    await page.click("Stop process");
    await page.until(`document.querySelector("dialog")?.ariaLabel === "Force kill Claude Code?"`);
    assert.deepEqual(posted("/api/agents/stop"), [{ id: "4", force: false, confirm: true }]);
    await page.click("Force kill");
    await page.until(`!document.querySelector("dialog")`);
    assert.deepEqual(posted("/api/agents/stop").at(-1), { id: "4", force: true, confirm: true });
    await page.click("Stop T3 Code server");
    await page.until(`document.querySelector("dialog input[type=checkbox]")`);
    assert.equal(await disabled("Stop process"), true);
    await page.click("Cancel");
  });

  test("writes to a thread", async () => {
    await page.click("Message to Fix the build");
    await page.until(`document.activeElement.matches("dialog textarea")`);
    assert.equal(await disabled("Send message"), true);
    await page.send("Input.insertText", { text: "Run the tests" });
    await page.click("Send message");
    await page.until(`!document.querySelector("dialog")`);
    const sent = { threadId: "thread:1", text: "Run the tests", confirm: true };
    assert.deepEqual(posted("/api/t3/message"), [sent]);
  });

  test("a message that is still on its way does not close the next dialog", async () => {
    let deliver = () => {};
    delivery = new Promise((resolve) => (deliver = () => resolve({ ok: true })));
    await page.click("Message to Fix the build");
    await page.until(`document.activeElement.matches("dialog textarea")`);
    await page.send("Input.insertText", { text: "First" });
    await page.click("Send message");
    await page.click("Cancel");
    await page.click("Message to Fix the build");
    await page.until(`document.activeElement.matches("dialog textarea")`);
    await page.send("Input.insertText", { text: "Draft" });
    deliver();
    await page.until(`document.body.textContent.includes("Message sent")`);
    assert.equal(await page.run(`document.querySelector("dialog textarea")?.value`), "Draft");
    await page.click("Cancel");
    delivery = undefined;
  });

  test("compares all machines, whatever the selected device is", async () => {
    await page.click("Fleet");
    await page.click("Activity");
    const names = `[...document.querySelectorAll(".activity article")].map((a) => a.ariaLabel)`;
    await page.until(`${names}.length === 4`);
    const text = await page.run<string>(`document.querySelector(".activity").textContent`);
    for (const part of ["12.5%", "2h 0m", "Enable Remote Login", "No telemetry. iOS"])
      assert.ok(text.includes(part), part);
    const before = await page.run(`localStorage.fleetDevice`);
    await page.click("Machine");
    await page.click("iPhone 17 Pro");
    await page.until(`${names}.join() === "iPhone 17 Pro"`);
    assert.equal(await page.run(`localStorage.fleetDevice`), before);
    await requested("/api/devices/iphone/ping");
    await page.click("Devices");
  });

  test("shows a terminal next to the screen, remembers it, and keeps the connection", async () => {
    await page.click("Screen");
    await signIn("Connect");
    const connections = () => fleet.requests.filter((r) => r.startsWith("/ws/vnc")).length;
    const before = connections();
    await page.click("Layout: Screen only");
    assert.equal(await page.run(`document.querySelector(".menu").textContent.includes("Trackpad")`), false);
    await page.click("With terminal");
    await page.until(`document.querySelector(".pane .picker") && document.querySelector(".tools")`);
    assert.equal(connections(), before);
    // No button may end up outside of the screen's half.
    const outside = `(() => {
      const half = document.querySelector(".remote").getBoundingClientRect();
      return [...document.querySelectorAll(".tools > *, .keys > *, .extras")].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.left < half.left - 1 || r.right > half.right + 1 || r.top < half.top - 1;
      }).map((e) => e.ariaLabel || e.textContent);
    })()`;
    await page.click("More");
    for (const width of [390, 760, 768, 960, 1024, 1140, 1280]) {
      await page.resize({ width, height: 844 });
      assert.deepEqual(await page.run(outside), [], `${width} wide`);
    }
    await page.resize();
    await page.click("Less");
    await page.click("Hide terminal");
    await page.until(`!document.querySelector(".pane")`);

    await page.click("Fullscreen");
    await page.click("Controls");
    await page.click("Layout: Screen only");
    await page.click("With terminal");
    await page.until(`document.querySelector(".pane .picker") && !document.querySelector(".remote.full")`);
    await page.click("Hide terminal");
    await page.click("Layout: Screen only");
    await page.click("With terminal");
    await page.click("Disconnect"); // In control, the page would ask before it closes.
    await page.reload();
    await page.until(`document.querySelector(".pane .picker") && document.querySelector(".connect")`);
    await page.click("Hide terminal");
    assert.equal(await page.run("localStorage.fleetLayout"), "screen");
  });

  test("clicks where the trackpad left the pointer, in every layout", async () => {
    await page.touchScreen(true);
    await page.resize({ width: 390, height: 844, mobile: true });
    await page.reload();
    await signIn("Connect");
    assert.equal(await page.run(`!!document.querySelector(".clicks")`), false);
    await page.click("Take control");
    await page.click("Layout: Screen only");
    await page.click("Trackpad below");
    await page.until(`document.querySelector(".below .pad") && document.querySelector(".clicks")`);
    const buttons = async (count: number) => {
      for (let i = 0; i < 40 && fleet.screen.buttons.length < count; i++)
        await new Promise((resolve) => setTimeout(resolve, 25));
      return fleet.screen.buttons.splice(0);
    };
    fleet.screen.buttons.length = 0;
    await page.click("Click");
    const [down, up] = await buttons(2);
    const [x, y] = down!.slice(2).split(",").map(Number);
    assert.ok(Math.abs(x! - 640) < 5 && Math.abs(y! - 400) < 5, down);
    assert.equal(up, "0" + down!.slice(1));

    const pad = await page.run<{ x: number; y: number }>(`(() => {
      const r = document.querySelector(".pad").getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    const touch = (type: string, points: object[]) =>
      page.send("Input.dispatchTouchEvent", { type, touchPoints: points });
    await touch("touchStart", [pad]);
    for (const step of [10, 20, 30]) await touch("touchMove", [{ x: pad.x - step, y: pad.y - step }]);
    await touch("touchEnd", []);
    await page.click("Right-click");
    const right = await buttons(2);
    assert.match(right[0]!, /^4@/);
    const [rx, ry] = right[0]!.slice(2).split(",").map(Number);
    assert.ok(rx! < x! - 50 && ry! < y! - 50, right[0]);
    await page.click("Double-click");
    const at = right[0]!.slice(1);
    assert.deepEqual(await buttons(4), ["1" + at, "0" + at, "1" + at, "0" + at]);

    // Moving the bar neither clicks nor folds it. A tap on its handle folds it.
    const place = () =>
      page.run<{ x: number; y: number }>(`(() => {
        const r = document.querySelector(".clicks .handle").getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })()`);
    const from = await place();
    await touch("touchStart", [from]);
    for (const step of [20, 40, 60]) await touch("touchMove", [{ x: from.x, y: from.y - step }]);
    await touch("touchEnd", []);
    const to = await place();
    assert.ok(Math.abs(from.y - 60 - to.y) < 3, `${from.y} to ${to.y}`);
    assert.equal(await page.run(`!!document.querySelector(".clicks [aria-expanded=true]")`), true);
    await page.click("Watch only");
    await page.click("Take control");
    assert.ok(Math.abs((await place()).y - to.y) < 3, "keeps its place");
    await page.click("Hide mouse buttons");
    await page.until(`document.querySelectorAll(".clicks button").length === 1`);
    await page.click("Show mouse buttons");
    assert.deepEqual(fleet.screen.buttons, []);
    await page.click("Watch only");
    await page.until(`!document.querySelector(".clicks")`);
    await page.click("Disconnect");
    await page.run("localStorage.clear()");
    await page.touchScreen(false);
    await page.resize();
    await page.reload();
    await page.until(`document.querySelector("header .device-menu")?.ariaLabel?.includes("Online")`);
    await page.click("Terminal");
  });

  test("kills a session only after a confirmation, and names new ones", async () => {
    await page.click("Kill build");
    await page.click("Cancel");
    assert.ok(!fleet.requests.some((r) => r.startsWith("/api/tmux/kill")));
    await page.click("Kill build");
    await page.click("Kill session");
    await page.until(`!document.body.textContent.includes("build")`);
    const body = { deviceId: "mac-mini", session: "build", confirm: true };
    await requested("/api/tmux/kill " + JSON.stringify(body));
    await page.click("New session");
    await page.until(`document.querySelector(".terminal")`);
    await requested("session=session-1&create=1");
  });

  test("attaches when it reconnects, unless the name of the new session was taken", async () => {
    const opened = () => fleet.requests.filter((r) => r.startsWith("/ws/terminal"));
    async function reconnect() {
      const before = opened().length;
      await page.click("Reconnect");
      for (let i = 0; i < 40 && opened().length === before; i++)
        await new Promise((resolve) => setTimeout(resolve, 25));
      await page.until(`document.querySelector(".shell-header").textContent.includes("Connected")`);
      return opened().at(-1)!.includes("create=1");
    }
    await page.until(`document.querySelector(".shell-header").textContent.includes("Connected")`);
    fleet.terminal!.send(JSON.stringify({ type: "exit", code: 1 }));
    assert.equal(await reconnect(), true);
    // SSH that failed, or a missing tmux, says nothing about the name.
    fleet.terminal!.send(Buffer.from("ssh: connect to host: timed out"));
    fleet.terminal!.send(JSON.stringify({ type: "exit", code: 255 }));
    assert.equal(await reconnect(), true);
    fleet.terminal!.send(Buffer.from("\x1b[?1049h")); // tmux is there.
    fleet.terminal!.send(JSON.stringify({ type: "exit", code: 255 }));
    assert.equal(await reconnect(), false);
  });

  test("a hidden page disconnects after a while, unless it mirrors the clipboard", async () => {
    const watching = async (count: number) => {
      for (let i = 0; i < 80 && fleet.watching !== count; i++)
        await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(fleet.watching, count);
    };
    const show = (visible: boolean) =>
      page.run(`(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => ${!visible} });
        document.dispatchEvent(new Event("visibilitychange"));
      })()`);
    const mirror = (macSyncEnabled: boolean) =>
      fleet.push({ type: "clipboard", clipboard: { items: [], macSyncEnabled } });
    await page.run(`{
      const real = window.setTimeout;
      window.realTimeout = real;
      window.setTimeout = (run, ms, ...rest) => real(run, ms === 60000 ? 100 : ms, ...rest);
    }`);
    await watching(1);
    await show(false);
    await watching(0);
    await new Promise((resolve) => setTimeout(resolve, 700)); // A lost connection is back by then.
    assert.equal(fleet.watching, 0);
    await show(true);
    await watching(1);
    mirror(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await show(false);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(fleet.watching, 1);
    mirror(false);
    await watching(0);
    await show(true);
    await watching(1);
    await page.run("delete document.hidden; window.setTimeout = window.realTimeout");
  });

  const toast = (text: string) =>
    page.until(`document.querySelector(".toast")?.textContent.includes(${JSON.stringify(text)})`);

  test("sends a long paste in parts, and refuses one that the server would not take", async () => {
    const paste = (length: number) =>
      page.run(`(() => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", "x".repeat(${length}));
        document.querySelector(".xterm-helper-textarea")
          .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      })()`);
    fleet.typed.length = 0;
    await paste(5_000_000);
    await toast("too much to paste");
    await paste(3_000_000);
    const total = () => fleet.typed.reduce((sum, text) => sum + text.length, 0);
    for (let i = 0; i < 100 && total() < 3_000_000; i++)
      await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(total(), 3_000_000);
    assert.ok(fleet.typed.every((text) => text.length < 100_000));
  });

  test("does not paste into a shell that was opened meanwhile", async () => {
    await page.run(`navigator.clipboard
      ? (navigator.clipboard.readText = () => new Promise((resolve) => (window.answer = resolve)))
      : Object.defineProperty(navigator, "clipboard", {
          value: { readText: () => new Promise((resolve) => (window.answer = resolve)) } }) && 0`);
    fleet.typed.length = 0;
    await page.click("Paste");
    fleet.terminal!.close();
    await page.click("Reconnect");
    await page.until(`document.querySelector(".shell-header").textContent.includes("Connected")`);
    await page.run(`answer("for the old shell")`);
    await page.click("Paste");
    await page.run(`answer("for this one")`);
    for (let i = 0; i < 40 && !fleet.typed.length; i++)
      await new Promise((resolve) => setTimeout(resolve, 25));
    assert.deepEqual(fleet.typed, ["for this one"]);
  });

  test("keeps a text that is too long for the shared clipboard", async () => {
    await page.click("Files");
    const field = `document.querySelector("textarea[aria-label='Shared text']")`;
    await page.until(field);
    await page.run(`(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set
        .call(${field}, "ñ".repeat(600_000));
      ${field}.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await page.click("Send");
    await toast("over 1 MB");
    assert.equal(await page.run(`${field}.value.length`), 600_000);
  });

  test("shows no old or impossible readings", async () => {
    await page.click("Fleet");
    await page.click("Activity");
    const mini = `document.querySelector(".activity article[aria-label='Mac mini']").textContent`;
    await page.until(`${mini}.includes("2h 0m")`);
    fleet.push({ type: "telemetry", telemetry: { ...telemetry, diskUsedBytes: 0, diskTotalBytes: 0 } });
    await page.until(`${mini}.includes("Disk—")`);
    fleet.push({ type: "telemetry-error", deviceId: "mac-mini", code: "failed", message: "No answer" });
    await page.until(`${mini}.includes("No answer")`);
    assert.equal(await page.run(`${mini}.includes("2h 0m")`), false);
    fleet.push({ type: "telemetry", telemetry });
    await page.until(`${mini}.includes("2h 0m")`);
    await page.click("Devices");
  });

  test("dialogs follow what they are about", async () => {
    await page.click("Agents");
    await page.click("Message to Fix the build");
    await page.until(`document.activeElement.matches("dialog textarea")`);
    await page.send("Input.insertText", { text: "Draft" });
    fleet.push({ type: "t3", t3: { url: null, threads: [{ ...threads[0]!, status: "waiting" }] } });
    await page.until(`document.querySelector("dialog").textContent.includes("needs you")`);
    fleet.push({ type: "t3", t3: { url: null, threads: [] } });
    await page.until(`!document.querySelector("[aria-label='Message to Fix the build']")`);
    assert.equal(await page.run(`document.querySelector("dialog textarea").value`), "Draft");
    await page.click("Cancel");

    await page.click("Stop Claude Code");
    await page.until(`document.querySelector("dialog")`);
    assert.equal(await disabled("Stop process"), false);
    fleet.push({ type: "agents", agents: agents.filter((a) => a.id !== "4") });
    await page.until(`document.querySelector("dialog").textContent.includes("already ended")`);
    assert.equal(await disabled("Stop process"), true);
    await page.click("Cancel");
    fleet.push({ type: "agents", agents });
    fleet.push({ type: "t3", t3: { url: null, threads } });
  });

  test("does not open an app that was opened meanwhile", async () => {
    // The list is read every ten seconds, which is too long to wait here.
    const { identifier } = await page.send<{ identifier: string }>("Page.addScriptToEvaluateOnNewDocument", {
      source: `const every = setInterval; window.setInterval = (task, ms) => every(task, Math.min(ms, 100));`,
    });
    await page.reload();
    await page.click("Open Cursor");
    await page.until(`document.querySelector("dialog")`);
    assert.equal(await disabled("Open app"), false);
    cursorRuns = true;
    await page.until(`document.querySelector("dialog").textContent.includes("already open")`);
    assert.equal(await disabled("Open app"), true);
    await page.click("Cancel");
    cursorRuns = false;
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    await page.reload();
  });

  test("lets go of a mouse button when the focus or the connection is lost", async () => {
    await page.click("Screen");
    await signIn("Connect");
    const layer = `getComputedStyle(document.getElementById("noVNC_mouse_capture_elem")).display`;
    const buttons = async (count: number) => {
      for (let i = 0; i < 40 && fleet.screen.buttons.length < count; i++)
        await new Promise((resolve) => setTimeout(resolve, 25));
      return fleet.screen.buttons.splice(0).map((change) => change.split("@")[0]);
    };
    const [x, y] = await hover();
    fleet.screen.buttons.length = 0;
    await page.mouse("mousePressed", x, y, { button: "left", clickCount: 1 });
    assert.deepEqual(await buttons(1), ["1"]);
    await page.run(`dispatchEvent(new Event("blur"))`);
    assert.deepEqual(await buttons(1), ["0"]);
    assert.equal(await page.run(layer), "none");
    await page.mouse("mouseReleased", x, y, { button: "left", clickCount: 1 });

    await page.mouse("mousePressed", x, y, { button: "left", clickCount: 1 });
    assert.deepEqual(await buttons(1), ["1"]);
    fleet.screen.drop();
    await page.until(`document.querySelector(".connect")`);
    assert.equal(await page.run(layer), "none");
    await page.mouse("mouseReleased", x, y, { button: "left", clickCount: 1 });
  });

  test("a terminal that connects late does not take the keys from the screen", async () => {
    await page.reload();
    await signIn("Connect");
    await page.click("Layout: Screen only");
    await page.click("With terminal");
    let ready = () => {};
    fleet.terminalReady = new Promise((resolve) => (ready = resolve));
    await page.click("Open terminal");
    await page.until(`document.querySelector(".xterm-helper-textarea")`);
    await page.run(`document.querySelector(".remote button").focus()`);
    ready();
    const header = `document.querySelector(".shell-header").textContent`;
    await page.until(`${header}.includes("Connected")`);
    assert.equal(await page.run(`!!document.activeElement.closest(".remote")`), true);
    fleet.terminalReady = undefined;
    // Otherwise it is ready to type.
    await page.click("Close");
    await page.click("Open terminal");
    await page.until(`document.activeElement.matches(".xterm-helper-textarea")`);
    await page.click("Close");
    await page.click("Hide terminal");
    await page.click("Disconnect"); // In control, the page would ask before it closes.
  });

  test("keeps the screen when the terminal can no longer be loaded", async () => {
    await page.send("Network.enable");
    await page.send("Network.setCacheDisabled", { cacheDisabled: true });
    await page.send("Network.setBlockedURLs", { urls: ["*/assets/Terminal*.js"] });
    await page.reload();
    await signIn("Connect");
    await page.click("Layout: Screen only");
    await page.click("With terminal");
    await page.until(`document.querySelector(".pane [role=alert]")`);
    assert.equal(await page.run(`!!document.querySelector(".tools")`), true);
    await page.click("Hide terminal");
    await page.click("Disconnect");
    await page.send("Network.setBlockedURLs", { urls: [] });
    await page.send("Network.setCacheDisabled", { cacheDisabled: false });
  });

  test("shows a dialog above the on-screen keyboard", async () => {
    await page.resize({ width: 390, height: 844, mobile: true });
    await page.reload();
    await page.click("Connect");
    await page.until(`document.querySelector("dialog")`);
    // Headless browsers have no such keyboard. On iOS it only changes this.
    await page.run(`(() => {
      Object.defineProperty(visualViewport, "height", { value: 420, configurable: true });
      visualViewport.dispatchEvent(new Event("resize"));
    })()`);
    const edges = await page.run<[number, number]>(`(() => {
      const r = document.querySelector("dialog").getBoundingClientRect(); return [r.top, r.bottom];
    })()`);
    assert.ok(edges[0] >= 0 && edges[1] <= 420, edges.join());
    await page.reload();
  });

  test("keeps the buttons apart on a phone held sideways", async () => {
    await page.touchScreen(true);
    const insets = { top: 0, left: 59, right: 59, bottom: 21 };
    await page.send("Emulation.setSafeAreaInsetsOverride", { insets });
    await page.resize({ width: 874, height: 402, mobile: true });
    await page.reload();
    await signIn("Connect");
    await page.click("Take control");
    const gap = `document.querySelector(".side .zoom").getBoundingClientRect().top -
      document.querySelector(".side .tools").getBoundingClientRect().bottom`;
    for (const height of [402, 393, 390, 375, 360]) {
      await page.resize({ width: 874, height, mobile: true });
      const space = await page.run<number>(gap);
      assert.ok(space >= 0, `${space} at ${height}`);
    }
    await page.resize({ width: 874, height: 402, mobile: true });
    fleet.push({ type: "error", message: "Something went wrong" });
    await page.until(`document.querySelector(".content > [role=alert]")`);
    const space = await page.run<number>(gap);
    assert.ok(space >= 0, `${space} with a message`);
  });

  test("deletes words and lines as the on-screen keyboard asks", async () => {
    fleet.screen.keys.length = 0;
    const type = (inputType: string) =>
      page.run(`(() => {
        const field = document.querySelector(".remote-keyboard");
        field.value = "";
        field.dispatchEvent(new InputEvent("input", { inputType: "${inputType}", bubbles: true }));
      })()`);
    const press = (key: string, modifier: string) => [`+${modifier}`, `+${key}`, `-${key}`, `-${modifier}`];
    await type("deleteContentBackward");
    await received(["+ff08", "-ff08"]);
    await type("deleteContentForward");
    await received(["+ffff", "-ffff"]);
    await type("deleteWordBackward");
    await received(press("ff08", "ff7e"));
    await type("deleteSoftLineBackward");
    await received(press("ff08", CMD));
  });

  test("a click cancels the rest of a double-click", async () => {
    fleet.screen.buttons.length = 0;
    await page.run(`(() => {
      const named = (name) => [...document.querySelectorAll(".clicks button")].find((b) => b.textContent === name);
      named("Double-click").click();
      named("Right-click").click();
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 200)); // Longer than a double-click takes.
    assert.deepEqual(
      fleet.screen.buttons.splice(0).map((change) => change.split("@")[0]),
      ["1", "0", "4", "0"],
    );
  });

  test("approves a waiting device with its code, and revokes it after a question", async () => {
    await page.run(`location.hash = "#fleet"`);
    const gear = `[...document.querySelectorAll('a[href="#settings"]')].find((e) => e.checkVisibility())`;
    fleet.push({ type: "trust", pending: 1 });
    await page.until(
      `${gear}?.ariaLabel === "Settings. 1 waiting for approval" && ${gear}.querySelector("i")`,
    );
    await page.run(`${gear}.click()`);
    await page.until(`document.querySelector("h1").textContent === "Settings"`);
    await page.until(`document.querySelector(".settings")?.textContent.includes("has almost the same name")`);
    const type = async (text: string) => {
      await page.run(
        `document.querySelector("dialog input").focus(); document.querySelector("dialog input").select()`,
      );
      await page.send("Input.insertText", { text });
      await page.run(`document.querySelector("dialog .primary").click()`); // The row has a button of this name too.
    };
    await page.click("Approve iphone");
    await type("zzz999");
    await page.until(`document.querySelector("dialog [role=alert]")?.textContent.includes("not the code")`);
    await type("abc-234");
    await page.until(
      `!document.querySelector("dialog") && document.querySelector("[aria-label='Revoke iphone']")`,
    );
    assert.ok(!fleet.requests.some((r) => r.startsWith("/api/trust/revoke")));
    await page.click("Revoke iphone");
    await page.run(
      `[...document.querySelectorAll("dialog button")].find((b) => b.textContent === "Revoke").click()`,
    );
    await requested('/api/trust/revoke {"id":"n2"}');
    await page.until(`!document.querySelector("[aria-label='Revoke iphone']")`);
    await page.click("Approved only");
    await page.click("Cancel");
    assert.ok(!fleet.requests.some((r) => r.startsWith("/api/trust/mode")));
    await page.click("Approved only");
    await page.click("Require approval");
    await requested('/api/trust/mode {"mode":"approved-only"}');
  });

  test("gives way to the page of the server once the device is no longer trusted", async () => {
    fleet.refused = "<title>Waiting</title>Waiting for approval";
    fleet.drop();
    await page.until(`document.title === "Waiting"`);
    fleet.refused = "";
  });
});
