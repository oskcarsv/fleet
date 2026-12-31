import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/** FLEET_TEST_BROWSER, or the newest headless Chromium that Playwright has downloaded. */
export function findBrowser(): string | undefined {
  if (process.env.FLEET_TEST_BROWSER) return process.env.FLEET_TEST_BROWSER;
  const cache = join(homedir(), "Library/Caches/ms-playwright");
  if (!existsSync(cache)) return;
  return readdirSync(cache)
    .filter((name) => name.startsWith("chromium_headless_shell-"))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]))
    .map((name) => join(cache, name, `chrome-headless-shell-mac-${process.arch}`, "chrome-headless-shell"))
    .find(existsSync);
}

type Json = Record<string, unknown>;

export interface Page {
  send<T = Json>(method: string, params?: Json): Promise<T>;
  /** Runs an expression in the page and returns its value. */
  run<T>(expression: string): Promise<T>;
  /** Waits until the expression is true. */
  until(expression: string): Promise<void>;
  /** Clicks the button or link with this text or label. */
  click(name: string): Promise<void>;
  /** Emulates a window of this size, or the real one, and waits until the page has it. */
  resize(size?: { width: number; height: number; mobile?: boolean }): Promise<void>;
  /** Emulates a touch screen or takes it away, and waits until the page knows. */
  touchScreen(enabled: boolean): Promise<void>;
  /** Loads the page again and waits until the new one is there. */
  reload(): Promise<void>;
  mouse(type: string, x: number, y: number, more?: Json): Promise<void>;
  key(type: "rawKeyDown" | "keyUp", key: string, code: string, modifiers?: number): Promise<void>;
}

/** Starts a browser with an empty profile and opens one page, over the DevTools protocol. */
export async function openPage(browser: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const profile = await mkdtemp(join(tmpdir(), "fleet-browser-"));
  const child = spawn(browser, [
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--window-size=1280,860",
    "about:blank",
  ]);
  const exited = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
    child.once("error", () => resolve());
  });
  async function close() {
    child.kill();
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
  try {
    return { page: await connect(child), close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function connect(child: ChildProcessWithoutNullStreams): Promise<Page> {
  const address = await new Promise<string>((resolve, reject) => {
    let text = "";
    const timer = setTimeout(() => reject(new Error("The browser did not answer")), 15_000);
    child.once("error", reject);
    child.once("exit", () => reject(new Error("The browser did not start")));
    child.stderr.on("data", (chunk: Buffer) => {
      text += chunk;
      const found = /DevTools listening on (ws:\S+)/.exec(text)?.[1];
      if (!found) return;
      clearTimeout(timer);
      resolve(found);
    });
  });
  const socket = new WebSocket(address);
  await once(socket, "open", { signal: AbortSignal.timeout(5000) });
  const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
  let last = 0,
    sessionId: string | undefined,
    /** Size of the window without emulation. */
    real: [number, number] | undefined;
  socket.addEventListener("message", ({ data }) => {
    const { id, result, error } = JSON.parse(String(data));
    const call = waiting.get(id);
    waiting.delete(id);
    if (error) call?.reject(new Error(error.message));
    else call?.resolve(result as never);
  });
  const send = <T = Json>(method: string, params: Json = {}) =>
    new Promise<T>((resolve, reject) => {
      waiting.set(++last, { resolve, reject });
      socket.send(JSON.stringify({ id: last, method, params, sessionId }));
    });
  const { targetInfos } = await send<{ targetInfos: { type: string; targetId: string }[] }>(
    "Target.getTargets",
  );
  const { targetId } = targetInfos.find((target) => target.type === "page")!;
  sessionId = (await send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true }))
    .sessionId;
  await send("Page.enable");
  // DevTools answers before the page has followed. Two frames later, layout and
  // media queries are up to date, so that clicks land where things are.
  const frames = () =>
    page.run("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))");

  const page: Page = {
    send,
    async run<T>(expression: string) {
      const { result, exceptionDetails } = await send<{
        result: { value: T };
        exceptionDetails?: { exception?: { description?: string } };
      }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? "Failed in the page");
      return result.value;
    },
    async until(expression) {
      for (let i = 0; i < 100; i++) {
        if (await page.run<boolean>(`!!(${expression})`).catch(() => false)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error("Never became true: " + expression);
    },
    async click(name) {
      const find = `[...document.querySelectorAll("button,a")].find((e) => e.checkVisibility() &&
        (e.textContent.trim() === ${JSON.stringify(name)} || e.ariaLabel === ${JSON.stringify(name)}))`;
      await page.until(find);
      const { x, y } = await page.run<{ x: number; y: number }>(`(() => {
        const e = ${find}; e.scrollIntoView({ block: "nearest" });
        const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })()`);
      await page.mouse("mousePressed", x, y, { button: "left", clickCount: 1 });
      await page.mouse("mouseReleased", x, y, { button: "left", clickCount: 1 });
    },
    async resize(size) {
      real ??= await page.run<[number, number]>("[innerWidth, innerHeight]");
      if (size) {
        await send("Emulation.setDeviceMetricsOverride", { mobile: false, deviceScaleFactor: 1, ...size });
      } else await send("Emulation.clearDeviceMetricsOverride");
      const [width, height] = size ? [size.width, size.height] : real;
      await page.until(`innerWidth === ${width} && innerHeight === ${height}`);
      await frames();
    },
    async touchScreen(enabled) {
      await send("Emulation.setTouchEmulationEnabled", { enabled, maxTouchPoints: 5 });
      await page.until(`matchMedia("(any-pointer: coarse)").matches === ${enabled}`);
      await frames();
    },
    async reload() {
      await page.run("window.beforeReload = true");
      await send("Page.reload");
      await page.until(`!window.beforeReload && document.readyState === "complete"`);
      await frames();
    },
    async mouse(type, x, y, more = {}) {
      await send("Input.dispatchMouseEvent", { type, x, y, ...more });
    },
    async key(type, key, code, modifiers = 0) {
      await send("Input.dispatchKeyEvent", {
        type,
        key,
        code,
        modifiers,
        location: code.endsWith("Left") ? 1 : 0,
        windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
      });
    },
  };
  return page;
}
