import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { runInNewContext } from "node:vm";
import { describeProcess, linkProcesses, providerNames } from "../client/src/lib/agents.ts";
import { hasVisibleShape } from "../client/src/lib/cursor.ts";
import { deviceKind, pickDevice } from "../client/src/lib/devices.ts";
import { marks } from "../client/src/features/agents/provider-marks.ts";
import { staleKeys } from "../client/src/lib/held-keys.ts";
import { createKeyboardCapture } from "../client/src/lib/keyboard-capture.ts";
import { parseHash } from "../client/src/lib/route.ts";
import { newSessionName, sessionName, validSession } from "../client/src/lib/sessions.ts";
import { byteSize, parts } from "../client/src/lib/text.ts";

describe("remote pointer", () => {
  test("counts as visible only with enough solid pixels", () => {
    const picture = (solid: number, alpha = 255) =>
      Array.from({ length: 256 }, (_, i) => [0, 0, 0, i < solid ? alpha : 0]).flat();
    assert.equal(hasVisibleShape([]), false);
    assert.equal(hasVisibleShape(picture(0)), false);
    assert.equal(hasVisibleShape(picture(1)), false);
    assert.equal(hasVisibleShape(picture(256, 20)), false);
    assert.equal(hasVisibleShape(picture(16)), true); // A text cursor.
  });
});

describe("held keys", () => {
  const event = (type: string, code?: string, more = {}) => ({
    type,
    code,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...more,
  });

  test("finds releases that got lost, and nothing else", () => {
    assert.deepEqual(staleKeys(["MetaLeft", "KeyA"], event("mousemove")), ["MetaLeft"]);
    assert.deepEqual(staleKeys(["MetaLeft"], event("keydown", "KeyW", { metaKey: true })), []);
    assert.deepEqual(staleKeys(["ShiftLeft", "AltLeft"], event("keydown", "KeyW", { altKey: true })), [
      "ShiftLeft",
    ]);
    // The event itself releases Shift.
    assert.deepEqual(staleKeys(["ShiftLeft"], event("keyup", "ShiftLeft")), []);
    // macOS reports no release of a letter while ⌘ is down.
    assert.deepEqual(staleKeys(["KeyA", "MetaLeft"], event("keyup", "MetaLeft")), ["KeyA"]);
  });
});

describe("keyboard capture", () => {
  function setup(lock = async () => {}) {
    const log: string[] = [];
    const page = Object.assign(new EventTarget(), {
      fullscreenElement: null as unknown,
      documentElement: {
        requestFullscreen: async () => void page.change({}),
      },
      exitFullscreen: async () => page.change(null),
      change(element: unknown) {
        page.fullscreenElement = element;
        page.dispatchEvent(new Event("fullscreenchange"));
      },
    });
    const keyboard = {
      lock: () => {
        log.push("lock");
        return lock();
      },
      unlock: () => void log.push("unlock"),
    };
    const capture = createKeyboardCapture(page as never, keyboard, (on) => log.push(on ? "on" : "off"));
    return { page, capture, log };
  }

  test("locks in full screen and lets go of both", async () => {
    const { page, capture, log } = setup();
    assert.equal(await capture.start(), true);
    assert.ok(page.fullscreenElement);
    capture.stop();
    assert.equal(page.fullscreenElement, null);
    capture.stop();
    assert.deepEqual(log, ["lock", "on", "off", "unlock"]);
  });

  test("ends when the user leaves full screen", async () => {
    const { page, capture, log } = setup();
    await capture.start();
    page.change(null);
    assert.deepEqual(log, ["lock", "on", "off", "unlock"]);
    assert.equal(await capture.start(), true);
    capture.dispose();
    assert.equal(page.fullscreenElement, null);
  });

  test("starts again while the browser still leaves full screen", async () => {
    const { page, capture, log } = setup();
    const granted = Promise.withResolvers<void>();
    page.documentElement.requestFullscreen = async () => {
      await granted.promise;
      page.change({});
    };
    const started = capture.start();
    page.change(null); // Late news of the last time.
    granted.resolve();
    assert.equal(await started, true);
    assert.deepEqual(log, ["lock", "on"]);
    page.change(null);
    assert.deepEqual(log, ["lock", "on", "off", "unlock"]);
  });

  test("leaves full screen when the browser refuses", async () => {
    const { page, capture, log } = setup(() => Promise.reject(new Error("denied")));
    assert.equal(await capture.start(), false);
    assert.equal(page.fullscreenElement, null);
    assert.ok(!log.includes("on"));
  });

  test("does not capture after it was stopped while the browser asked", async () => {
    const answer = Promise.withResolvers<void>();
    const { page, capture, log } = setup(() => answer.promise);
    const started = capture.start();
    await new Promise(setImmediate);
    capture.stop();
    answer.resolve();
    assert.equal(await started, false);
    assert.equal(page.fullscreenElement, null);
    assert.ok(!log.includes("on"));
    assert.equal(log.at(-1), "unlock");
  });
});

describe("selected device", () => {
  const devices = [
    { id: "macbook-air", isHost: false },
    { id: "mac-mini", isHost: true },
  ] as const;

  test("falls back to the host when the stored one is unknown or gone", () => {
    assert.equal(pickDevice("macbook-air", [...devices]), "macbook-air");
    assert.equal(pickDevice("iphone", [...devices]), "mac-mini");
    for (const stored of [undefined, "", "toString", "old-mac"]) assert.equal(pickDevice(stored), "mac-mini");
    assert.equal(pickDevice("iphone"), "iphone");
  });

  test("comes from links that name one", () => {
    assert.deepEqual(parseHash("#screen/macbook-air"), { page: "Screen", device: "macbook-air" });
    assert.deepEqual(parseHash("#files"), { page: "Files" });
    assert.deepEqual(parseHash("#files/other"), { page: "Files" });
    assert.deepEqual(parseHash("#terminal/mac-mini/%2Fa%20b"), {
      page: "Terminal",
      device: "mac-mini",
      folder: "/a b",
    });
    assert.deepEqual(parseHash("#terminal/mac-mini/%"), { page: "Terminal", device: "mac-mini" });
    assert.deepEqual(parseHash(""), { page: "Fleet" });
  });

  test("has an icon for its kind", () => {
    const kind = (name: string, os?: string) => deviceKind({ name, os });
    assert.equal(kind("Mac mini"), "mini");
    assert.equal(kind("MacBook Air"), "laptop");
    assert.equal(kind("iPad Air"), "tablet");
    assert.equal(kind("iPhone 17 Pro"), "phone");
    assert.equal(kind("Studio", "macOS"), "computer");
    assert.equal(kind("Something"), "unknown");
  });
});

describe("terminal sessions", () => {
  test("get a free name when none is given", () => {
    assert.equal(newSessionName([]), "session-1");
    assert.equal(newSessionName(["session-1", "work", "session-3"]), "session-2");
    assert.notEqual(newSessionName(undefined), newSessionName(undefined));
    assert.ok(validSession(newSessionName(undefined)));
  });

  test("keep to the names that the server accepts", () => {
    assert.equal(sessionName("  my long job "), "my-long-job");
    assert.ok(validSession("my-long-job"));
    for (const name of ["", "a;b", "a.b", "ñ", "x".repeat(65)]) assert.ok(!validSession(name), name);
  });
});

describe("text", () => {
  test("is cut without breaking a character", () => {
    const text = "ab😀cd😀";
    for (const size of [1, 2, 3, 4, 100]) {
      const cut = [...parts(text, size)];
      assert.equal(cut.join(""), text);
      assert.ok(cut.every((part) => part.isWellFormed() && part.length <= size + 1));
    }
    assert.deepEqual([...parts("", 3)], []);
    assert.equal(byteSize("ñ😀"), 6);
  });
});

describe("offline shell", () => {
  test("keeps the files of the previous version for pages that are still open", async () => {
    const stores = new Map<string, Map<string, string>>();
    const storage = (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const files = stores.get(name)!;
      return {
        addAll: async (list: { url: string }[]) => list.forEach(({ url }) => files.set(url, name)),
        match: async ({ url }: { url: string }) => files.get(url),
      };
    };
    const caches = {
      open: async (name: string) => storage(name),
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
      match: async ({ url }: { url: string }) => [...stores.values()].map((s) => s.get(url)).find(Boolean),
    };
    const source = readFileSync(new URL("../client/sw.js", import.meta.url), "utf8");
    async function install(version: number) {
      const listeners: Record<string, (event: object) => void> = {};
      const self = {
        addEventListener: (type: string, listener: (event: object) => void) => (listeners[type] = listener),
        skipWaiting: async () => {},
        clients: { claim: async () => {} },
      };
      runInNewContext(source, {
        ...{ self, caches, URL, cacheName: `fleet-${version}`, list: [`https://fleet/assets/${version}.js`] },
        ...{ location: { origin: "https://fleet" }, fetch: async () => "network" },
        Request: class {
          url: string;
          constructor(url: string) {
            this.url = url;
          }
        },
      });
      for (const type of ["install", "activate"])
        await new Promise((resolve, reject) =>
          listeners[type]!({ waitUntil: (task: Promise<void>) => task.then(resolve, reject) }),
        );
      return (path: string) =>
        new Promise((resolve) =>
          listeners.fetch!({
            request: { method: "GET", url: "https://fleet" + path },
            respondWith: resolve,
          }),
        );
    }
    await install(1);
    let get = await install(2);
    assert.equal(await get("/assets/1.js"), "fleet-1");
    assert.equal(await get("/assets/2.js"), "fleet-2");
    get = await install(3);
    assert.deepEqual([...stores.keys()], ["fleet-2", "fleet-3"]);
    assert.equal(await get("/assets/1.js"), "network");
  });
});

describe("agents", () => {
  test("have a logo from the licensed set, except where it has none", () => {
    const without = Object.keys(providerNames).filter((name) => !marks[name as keyof typeof marks]);
    assert.deepEqual(without, ["t3", "other"]);
    for (const mark of Object.values(marks)) assert.match(mark.path, /^M[\d\s.,a-z-]+$/i);
  });

  test("links a thread to its process only by the conversation", () => {
    const threads = [{ id: "t1", conversation: "c1" }, { id: "t2" }, { id: "t3", conversation: "c3" }];
    const agents = [{ id: "p1", conversation: "c1" }, { id: "p2" }];
    assert.deepEqual([...linkProcesses(threads, agents)], [["t1", "p1"]]);
    assert.equal(linkProcesses([...threads, { id: "t4", conversation: "c1" }], agents).size, 0);
    // Two processes claim it, so neither is certain.
    assert.equal(linkProcesses(threads, [...agents, { id: "p3", conversation: "c1" }]).size, 0);
  });

  test("says what each process is for", () => {
    assert.match(describeProcess("T3 Code server"), /Keep it on/);
    assert.match(describeProcess("T3 Code (Beta) app"), /window/);
    assert.equal(describeProcess("Something new"), "Coding agent.");
  });
});
