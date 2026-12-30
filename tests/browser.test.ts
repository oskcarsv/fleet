import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { CodingAgentSession } from "../shared/types.ts";
import { findBrowser, openPage, type Page } from "./support/browser.ts";
import { serveFakeFleet } from "./support/fake-fleet.ts";

const browser = findBrowser();
const CMD = "ffe9";
const SECRET = "made-up-password";
/** DevTools modifier bit of ⌘. */
const META = 4;

describe("in a browser", { skip: !browser && "No headless Chromium found" }, () => {
  let out: string, page: Page, close: () => Promise<void>;
  let fleet: Awaited<ReturnType<typeof serveFakeFleet>>;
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
    fleet = await serveFakeFleet(out, [{ type: "agents", agents }], {
      appIcon: async (id) => {
        if (id !== "installed") throw new Error("Not installed");
        return readFile(join(client, "public/fleet-192.png"));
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
    await page.send("Page.reload");
    await page.until(`document.querySelector("header .device-menu")?.ariaLabel?.includes("Online")`);
    assert.equal(await selected(), "MacBook Air");
    await page.run(`localStorage.fleetDevice = "gone"`);
    await page.send("Page.reload");
    await page.until(`document.querySelector("header .device-menu")?.textContent === "Mac mini"`);
  });

  test("shows the app's icon, else the logo, else a plain sign", async () => {
    await page.click("Agents");
    const icons = `[...document.querySelectorAll(".work-row .provider")].map((e) => {
      const image = e.querySelector("img");
      if (image) return image.naturalWidth > 0 ? "app" : "loading";
      return e.querySelector("svg[fill=none]") ? "sign" : "logo";
    })`;
    await page.until(`document.querySelector(".work-row") && !${icons}.includes("loading")`);
    assert.deepEqual(await page.run(icons), ["app", "logo", "sign", "logo"]);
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
    await requested("session=session-1");
  });
});
