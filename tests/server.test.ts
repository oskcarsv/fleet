import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { WebSocket } from "ws";
import type { FleetApp } from "../server/app.ts";
import type {
  CodingAgentSession,
  FileEntry,
  FileListing,
  FleetDevice,
  HostApp,
  ServerEvent,
  T3State,
  TrafficState,
} from "../shared/types.ts";

const base = await realpath(await mkdtemp(join(tmpdir(), "fleet-test-")));
const root = join(base, "root");
const clientDir = join(base, "client");
await mkdir(join(root, "docs"), { recursive: true });
await mkdir(clientDir);
await writeFile(join(clientDir, "index.html"), "<title>Fleet</title>");
await writeFile(join(base, "secret.txt"), "secret");
await writeFile(join(root, "hello.txt"), "hello world");
await writeFile(join(root, "page.html"), "<script>alert(1)</script>");
await writeFile(join(root, "image.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
await symlink(join(base, "secret.txt"), join(root, "escape.txt"));

// The configuration is read on import, so these must be set before it.
process.env.FLEET_FILES_ROOT = root;
process.env.SHELL = "/bin/sh";
process.env.FLEET_T3_HOME = join(base, "no-t3");
process.env.FLEET_CONFIG = join(base, "settings", "config.json");
// Its own tmux server, away from the real sessions.
process.env.TMUX_TMPDIR = base;
delete process.env.TMUX;
const { createApp } = await import("../server/app.ts");
const { Network } = await import("../server/tailscale/network.ts");
const { AppControl } = await import("../server/services/app-control.ts");
const { ProcessControl } = await import("../server/services/process-control.ts");
const { processId } = await import("../server/collectors/agents/processes.ts");

const pasteboard = { text: "copied before sync", secret: false, change: 0, markedConcealed: false };
/** Programs that opening or quitting an app would have run. */
const appCalls: string[][] = [];
/** The only process that the server may stop here. It does not exist. */
const agent = {
  ...{ pid: 4_000_001, ppid: 1, state: "S", cpuPercent: 0, rssKb: 1, elapsed: 100, cpuSeconds: 0 },
  command: "claude",
};
const agentId = processId(agent, 1000);
const signals: string[] = [];
/** This Mac and an iPhone, next to a machine that is not part of the fleet. */
class FakeNetwork extends Network {
  override async status() {
    const node = (name: string, last: number) => ({
      DNSName: `${name}.tailnet.ts.net.`,
      TailscaleIPs: [`100.64.0.${last}`, `fd7a:115c:a1e0::${last}`],
      Online: true,
    });
    const Peer = { phone: node("iphone", 9), server: node("build-server", 50) };
    return { BackendState: "Running", MagicDNSSuffix: "tailnet.ts.net", Self: node("mac-mini", 1), Peer };
  }
}
let app: FleetApp;
let server: Server;
let origin: string;
let port: number;

before(async () => {
  app = createApp({
    network: new FakeNetwork(),
    clientDir,
    idleBodyMs: 300,
    apps: new AppControl(
      {
        installed: { path: async (id) => (id === "com.openai.codex" ? null : `/Applications/${id}.app`) },
        processes: async () => ({ at: 0, rows: [] }),
        run: async (...call) => {
          appCalls.push(call.flat() as string[]);
          return { code: 0, stdout: "1", stderr: "" };
        },
      },
      0,
    ),
    processes: new ProcessControl(
      async () => [{ id: agentId, pid: agent.pid, provider: "claude" } as CodingAgentSession],
      {
        processes: async () => ({ at: 1000, rows: [agent] }),
        kill: (pid, signal) => void signals.push(`${signal} ${pid}`),
      },
      0,
    ),
    pasteboard: {
      read: async () => pasteboard.text,
      write: async (text, concealed = false) =>
        void Object.assign(pasteboard, { text, markedConcealed: concealed, change: pasteboard.change + 1 }),
      inspect: async () => ({ change: String(pasteboard.change), concealed: pasteboard.secret }),
    },
  });
  await app.start();
  server = app.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
});

after(async () => {
  await app.stop();
  server.close();
  server.closeAllConnections();
  await rm(base, { recursive: true, force: true });
});

/** fetch() cannot send forbidden headers such as Host. */
function raw(path: string, headers: Record<string, string> = {}, method = "GET") {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject).end();
  });
}

const files = (path: string, extra = "") =>
  `${origin}/api/files/content?device=mac-mini&path=${encodeURIComponent(path)}${extra}`;

const upload = (name: string, body: string, extra = "") =>
  fetch(
    `${origin}/api/files/upload?device=mac-mini&path=${encodeURIComponent(join(root, "docs"))}` +
      `&name=${encodeURIComponent(name)}${extra}`,
    { method: "POST", body, headers: { Origin: origin } },
  );

async function rejected(path: string, headers: Record<string, string>): Promise<number> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
  ws.on("error", () => {});
  const [, res] = (await once(ws, "unexpected-response")) as [unknown, { statusCode: number }];
  ws.terminate();
  return res.statusCode;
}

const tmux = (...args: string[]) => spawnSync("tmux", args, { encoding: "utf8" });

describe("app icons", () => {
  const icon = (id: string, headers: Record<string, string> = {}) =>
    fetch(`${origin}/api/app-icon/${id}`, { headers });

  test("serves the icon of an installed app, once per version", async () => {
    const response = await icon("com.apple.Terminal"); // Comes with macOS.
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("cache-control"), "private, max-age=3600");
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.toString("latin1", 1, 4), "PNG");
    const etag = response.headers.get("etag")!;
    for (const tags of [etag, `W/${etag}`, `"older", ${etag}`]) {
      const again = await icon("com.apple.Terminal", { "If-None-Match": tags });
      assert.equal(again.status, 304, tags);
      assert.equal((await again.arrayBuffer()).byteLength, 0);
    }
    assert.equal((await icon("com.apple.Terminal", { "If-None-Match": '"older"' })).status, 200);
  });

  test("knows only the listed apps", async () => {
    for (const id of [
      "com.apple.finder",
      "com.apple.terminal",
      "..%2F..%2FApplications%2FSafari",
      "com.apple.Terminal'%20%7C%7C%20kMDItemFSName%20%3D%3D%20'*",
      "$(id)",
      "__proto__",
    ])
      assert.equal((await icon(id)).status, 404, id);
    assert.equal((await fetch(`${origin}/api/app-icon/com.apple.Terminal`, { method: "POST" })).status, 403);
  });

  test("stands behind the request guard", async () => {
    const path = "/api/app-icon/com.apple.Terminal";
    assert.equal((await raw(path, { Host: "evil.example" })).status, 403);
    assert.equal((await raw(path, { "Sec-Fetch-Site": "cross-site" })).status, 403);
    assert.equal((await raw(path, { "X-Forwarded-For": "203.0.113.9" })).status, 403);
  });
});

describe("control of apps, agents and threads", () => {
  const ROUTES = ["/api/apps", "/api/agents/stop", "/api/t3/message"];
  const post = async (path: string, body: unknown, headers: Record<string, string> = { Origin: origin }) => {
    const response = await fetch(origin + path, { method: "POST", body: JSON.stringify(body), headers });
    return [response.status, ((await response.json()) as { code?: string }).code];
  };

  test("lists apps and opens one after a confirmation", async () => {
    const apps = (await (await fetch(origin + "/api/apps")).json()) as HostApp[];
    assert.ok(apps.some((a) => a.bundleId === "com.apple.Terminal" && !a.running));
    assert.ok(!apps.some((a) => a.bundleId === "com.openai.codex"));
    const open = { bundleId: "com.apple.Terminal", action: "open" };
    assert.deepEqual(await post("/api/apps", open), [400, "confirmation_required"]);
    assert.deepEqual(appCalls, []);
    assert.deepEqual(await post("/api/apps", { ...open, confirm: true }), [200, undefined]);
    assert.deepEqual(appCalls, [["/usr/bin/open", "/Applications/com.apple.Terminal.app"]]);
    const missing = { bundleId: "com.openai.codex", action: "open", confirm: true };
    assert.deepEqual(await post("/api/apps", missing), [404, "app_missing"]);
  });

  test("stops a listed process, and forces it only afterwards", async () => {
    const stop = (force: boolean) => post("/api/agents/stop", { id: agentId, force, confirm: true });
    assert.deepEqual(await stop(true), [409, "stop_first"]);
    assert.deepEqual(await stop(false), [200, undefined]);
    assert.deepEqual(await stop(true), [200, undefined]);
    assert.deepEqual(signals, [`SIGTERM ${agent.pid}`, `SIGKILL ${agent.pid}`]);
  });

  test("refuses other pages, other methods and unknown targets", async () => {
    for (const path of ROUTES) {
      assert.deepEqual(await post(path, { confirm: true }, {}), [403, "origin_forbidden"]);
      assert.deepEqual(await post(path, { confirm: true }, { Origin: "https://evil.example" }), [
        403,
        "origin_forbidden",
      ]);
      assert.deepEqual(await post(path, {}), [400, "confirmation_required"]);
    }
    assert.equal((await fetch(origin + "/api/agents/stop")).status, 404);
    assert.equal((await fetch(origin + "/api/t3/message")).status, 404);
    const id = processId({ ...agent, pid: process.pid }, 1000);
    const stop = { id, force: false, confirm: true };
    assert.deepEqual(await post("/api/agents/stop", stop), [404, "process_missing"]);
    const message = { threadId: "thread:unknown", text: "Hello", confirm: true };
    assert.deepEqual(await post("/api/t3/message", message), [404, "thread_missing"]);
  });

  test("allows a limited number of actions in a minute, for all of them together", async () => {
    let status = 0;
    for (let i = 0; i < 25 && status !== 429; i++) status = (await post(ROUTES[i % 3]!, {}))[0] as number;
    assert.equal(status, 429);
    for (const path of ROUTES) assert.deepEqual(await post(path, {}), [429, "rate_limited"]);
    assert.equal((await fetch(origin + "/api/apps")).status, 200);
  });
});

describe("tmux sessions", () => {
  const kill = async (body: unknown) => {
    const response = await fetch(`${origin}/api/tmux/kill`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { Origin: origin },
    });
    return [response.status, ((await response.json()) as { code?: string }).code];
  };

  test("kills only what was named and confirmed", async () => {
    const request = { deviceId: "mac-mini", session: "work", confirm: true };
    assert.deepEqual(await kill({ ...request, confirm: undefined }), [400, "confirmation_required"]);
    assert.deepEqual(await kill({ ...request, confirm: "true" }), [400, "confirmation_required"]);
    for (const session of ["", "a;b", "=work", "work:0", "$(id)", ["work"], null, undefined])
      assert.deepEqual(await kill({ ...request, session }), [400, "invalid_session"], String(session));
    assert.equal((await kill({ ...request, deviceId: "iphone" }))[0], 400);
    assert.equal((await kill({ ...request, deviceId: ["mac-mini"] }))[0], 400);
    assert.equal((await kill(null))[0], 400);
  });

  test("matches the whole name", { skip: tmux("-V").error && "tmux is not installed" }, async (t) => {
    t.after(() => tmux("kill-server"));
    const created = tmux("-f", "/dev/null", "new-session", "-d", "-s", "work-2", "sleep 60");
    assert.equal(created.status, 0, created.stderr);
    const request = { deviceId: "mac-mini", session: "work", confirm: true };
    assert.deepEqual(await kill(request), [404, "session_missing"]);
    const names = async () =>
      ((await (await fetch(`${origin}/api/tmux?device=mac-mini`)).json()) as { name: string }[]).map(
        (s) => s.name,
      );
    assert.deepEqual(await names(), ["work-2"]);
    assert.deepEqual(await kill({ ...request, session: "work-2" }), [200, undefined]);
    assert.deepEqual(await names(), []);
  });

  test("never attaches in place of a new session", { skip: tmux("-V").error && "No tmux" }, async (t) => {
    t.after(() => tmux("kill-server"));
    tmux("-f", "/dev/null", "new-session", "-d", "-s", "taken", "sleep 60");
    /** Which session the terminal ends up in, or how it ends. */
    const open = async (query: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal?device=mac-mini&session=${query}`, {
        headers: { Origin: origin },
      });
      const closed = once(ws, "close");
      let result: unknown;
      ws.on("message", (data, isBinary) => {
        if (!isBinary) result = JSON.parse(String(data));
      });
      for (let i = 0; i < 100 && !result; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        result ||= tmux("list-clients", "-F", "#{session_name}").stdout.trim();
      }
      ws.close();
      await closed;
      return result;
    };
    assert.deepEqual(await open("taken&create=1"), { type: "exit", code: 1 });
    assert.equal(await open("taken"), "taken");
    tmux("kill-session", "-t", "taken");
    assert.equal(await open("fresh&create=1"), "fresh");
  });
});

describe("request guard", () => {
  test("rejects unknown hosts, foreign origins and Funnel", async () => {
    assert.equal((await raw("/api/health")).status, 200);
    assert.equal((await raw("/api/health", { Host: `localhost:${port}` })).status, 200);
    assert.equal((await raw("/api/health", { Host: "evil.example" })).status, 403);
    assert.equal((await raw("/api/health", { Origin: "https://evil.example" })).status, 403);
    assert.equal((await raw("/api/health", { Origin: "null" })).status, 403);
    assert.equal((await raw("/api/health", { "Sec-Fetch-Site": "cross-site" })).status, 403);
    for (const path of ["/./api/health", "/x/../api/health", "/%2e/api/health"]) {
      assert.equal((await raw(path)).status, 200);
      assert.equal((await raw(path, { "Sec-Fetch-Site": "cross-site" })).status, 403, path);
    }
    for (const host of ["mac-mini", "mac-mini.tailnet.ts.net:8443", "100.64.0.1", "[fd7a:115c:a1e0::1]:1"]) {
      assert.equal((await raw("/api/health", { Host: host })).status, 200, host);
    }
    for (const host of ["user@localhost", "localhost/x", "0x7f000001", "localhost:", "[::1"]) {
      assert.equal((await raw("/api/health", { Host: host })).status, 403, host);
    }
    assert.equal((await raw("/api/health", { "Tailscale-Funnel-Request": "?1" })).status, 403);
  });

  test("checks the address forwarded by tailscale serve", async () => {
    const from = async (ip: string) => (await raw("/api/health", { "X-Forwarded-For": ip })).status;
    assert.equal(await from("100.64.0.9"), 200);
    assert.equal(await from("fd7a:115c:a1e0::9"), 200);
    assert.equal(await from("203.0.113.9"), 403);
  });

  test("lets only the four devices in, not the whole tailnet", async () => {
    const headers = { "X-Forwarded-For": "100.64.0.50" };
    const { status, body } = await raw("/api/health", headers);
    assert.deepEqual([status, (JSON.parse(body) as { code: string }).code], [403, "ip_forbidden"]);
    assert.equal(await rejected("/ws/terminal?device=mac-mini", { ...headers, Origin: origin }), 403);
  });

  test("does not accept a plain HTTP page behind the HTTPS proxy", async () => {
    const proxied = (scheme: string) =>
      raw("/api/power", { Origin: `${scheme}://127.0.0.1:${port}`, "X-Forwarded-Proto": "https" }, "POST");
    assert.equal((await proxied("http")).status, 403);
    assert.equal((await proxied("https")).status, 400);
  });

  test("ends a request whose body stops arriving", async () => {
    const stalled = request({
      host: "127.0.0.1",
      port,
      method: "POST",
      path: "/api/power",
      headers: { Origin: origin, "Content-Length": 100 },
    });
    stalled.write("{");
    const [error] = (await once(stalled, "error")) as [NodeJS.ErrnoException];
    assert.equal(error.code, "ECONNRESET");
  });

  test("changes need a matching Origin", async () => {
    assert.equal((await raw("/api/power", {}, "POST")).status, 403);
    assert.equal((await raw("/api/power", { Origin: "http://127.0.0.1:1" }, "POST")).status, 403);
  });

  test("WebSockets need a matching Origin", async () => {
    for (const path of ["/ws/events", "/ws/terminal?device=mac-mini", "/ws/vnc?device=mac-mini"]) {
      assert.equal(await rejected(path, {}), 403);
      assert.equal(await rejected(path, { Origin: "https://evil.example" }), 403);
    }
    assert.equal(await rejected("/ws/terminal?device=iphone", { Origin: origin }), 400);
    assert.equal(await rejected("/ws/terminal?device=mac-mini&session=a;b", { Origin: origin }), 400);
    const folder = (path: string, device = "mac-mini") =>
      rejected(`/ws/terminal?device=${device}&folder=${encodeURIComponent(path)}`, { Origin: origin });
    assert.equal(await folder(base), 403);
    assert.equal(await folder(join(root, "../secret.txt")), 403);
    assert.equal(await folder("docs"), 403);
    assert.equal(await folder(join(root, "escape.txt")), 403);
    assert.equal(await folder(join(root, "hello.txt")), 400);
    assert.equal(await folder(join(root, "$(id)")), 404);
    assert.equal(await folder(root, "macbook-air"), 400);
  });
});

describe("HTTP API", () => {
  test("lists the four devices", async () => {
    const devices = (await (await fetch(`${origin}/api/devices`)).json()) as FleetDevice[];
    assert.deepEqual(
      devices.map((d) => d.id),
      ["mac-mini", "macbook-air", "ipad-air", "iphone"],
    );
    assert.equal(devices.filter((d) => d.isHost).length, 1);
  });

  test("never runs an unconfirmed or invalid power action", async () => {
    const bodies = [
      { deviceId: "mac-mini", action: "sleep" },
      { deviceId: "mac-mini", action: "restart", confirm: "true" },
      { deviceId: "mac-mini", action: "explode", confirm: true },
      { deviceId: "iphone", action: "lock", confirm: true },
      null,
    ];
    for (const body of bodies) {
      const res = await fetch(`${origin}/api/power`, {
        method: "POST",
        headers: { Origin: origin },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 400);
    }
  });

  test("returns JSON errors and falls back to the app shell", async () => {
    const missing = await fetch(`${origin}/api/nope`);
    assert.equal(missing.status, 404);
    assert.equal(((await missing.json()) as { code: string }).code, "not_found");
    assert.match(await (await fetch(`${origin}/`)).text(), /Fleet/);
    assert.equal((await fetch(`${origin}/assets/missing.js`)).status, 404);
    assert.equal((await raw("/..%2f..%2fsecret.txt")).status, 403);
  });
});

describe("files", () => {
  test("lists inside the root only", async () => {
    const res = await fetch(`${origin}/api/files?device=mac-mini`);
    const listing = (await res.json()) as FileListing;
    assert.equal(listing.path, root);
    assert.equal(listing.parent, null);
    assert.ok(listing.entries.find((e) => e.name === "docs")?.isDirectory);
    const outside = await fetch(`${origin}/api/files?device=mac-mini&path=${encodeURIComponent(base)}`);
    assert.equal(outside.status, 403);
  });

  test("blocks traversal and escaping symlinks", async () => {
    for (const path of [
      "../secret.txt",
      join(root, "../secret.txt"),
      join(root, "escape.txt"),
      "/etc/passwd",
    ]) {
      assert.equal((await fetch(files(path))).status, 403, path);
    }
  });

  test("serves content without letting it run as a page", async () => {
    const html = await fetch(files(join(root, "page.html")));
    assert.match(html.headers.get("content-type")!, /^text\/plain/);
    const svg = await fetch(files(join(root, "image.svg")));
    assert.match(svg.headers.get("content-security-policy")!, /frame-ancestors 'self'; sandbox/);
    const download = await fetch(files(join(root, "hello.txt"), "&download=1"));
    assert.match(download.headers.get("content-disposition")!, /^attachment/);
    assert.equal(await download.text(), "hello world");
  });

  test("supports ranges", async () => {
    const part = await fetch(files(join(root, "hello.txt")), { headers: { Range: "bytes=6-" } });
    assert.equal(part.status, 206);
    assert.equal(await part.text(), "world");
    const bad = await fetch(files(join(root, "hello.txt")), { headers: { Range: "bytes=99-" } });
    assert.equal(bad.status, 416);
  });

  test("uploads, refuses silent overwrites and leaves no partial files", async () => {
    const created = await upload("año 1.txt", "one");
    assert.equal(created.status, 201);
    assert.equal(((await created.json()) as FileEntry).sizeBytes, 3);
    assert.equal((await upload("año 1.txt", "two")).status, 409);
    assert.equal(await readFile(join(root, "docs", "año 1.txt"), "utf8"), "one");
    assert.equal((await upload("año 1.txt", "two", "&overwrite=1")).status, 201);
    assert.equal(await readFile(join(root, "docs", "año 1.txt"), "utf8"), "two");
    // What replaces a private file or a script gets the same permissions.
    for (const mode of [0o600, 0o755]) {
      await chmod(join(root, "docs", "año 1.txt"), mode);
      assert.equal((await upload("año 1.txt", "two", "&overwrite=1")).status, 201);
      assert.equal((await stat(join(root, "docs", "año 1.txt"))).mode & 0o777, mode);
    }
    assert.equal((await upload("../evil.txt", "x")).status, 400);
    assert.deepEqual(await readdir(join(root, "docs")), ["año 1.txt"]);
  });
});

describe("WebSockets", () => {
  test("syncs the clipboard between clients, and with the Mac only when enabled", async () => {
    const open = async () => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/events`, { headers: { Origin: origin } });
      const seen: ServerEvent[] = [];
      const waiting = new Set<() => void>();
      ws.on("message", (data) => {
        seen.push(JSON.parse(String(data)) as ServerEvent);
        for (const wake of waiting) wake();
      });
      const until = async (match: (event: ServerEvent) => boolean) => {
        while (!seen.some(match)) {
          await new Promise<void>((resolve) => waiting.add(resolve));
        }
        waiting.clear();
      };
      await once(ws, "open");
      return { ws, seen, until };
    };
    const latest = (text: string) => (event: ServerEvent) =>
      event.type === "clipboard" && event.clipboard.items[0]?.text === text;

    const [a, b] = [await open(), await open()];
    a.ws.send(JSON.stringify({ type: "clipboard:set", text: "shared" }));
    await b.until(latest("shared"));
    assert.equal(pasteboard.text, "copied before sync");

    a.ws.send(JSON.stringify({ type: "clipboard:sync", enabled: true }));
    await b.until((e) => e.type === "clipboard" && e.clipboard.macSyncEnabled);
    Object.assign(pasteboard, { text: "copied on the Mac", change: pasteboard.change + 1 });
    await b.until(latest("copied on the Mac"));
    b.ws.send(JSON.stringify({ type: "clipboard:set", text: "from phone" }));
    await a.until(latest("from phone"));
    assert.equal(pasteboard.text, "from phone");

    const saved = await readFile(process.env.FLEET_CONFIG!, "utf8");
    assert.equal((JSON.parse(saved) as { clipboardSync: boolean }).clipboardSync, true);
    assert.ok(!saved.includes("from phone"));

    Object.assign(pasteboard, {
      text: "password manager secret",
      secret: true,
      change: pasteboard.change + 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 3500));
    assert.ok(!JSON.stringify([a.seen, b.seen]).includes("password manager secret"));
    assert.ok(!JSON.stringify([a.seen, b.seen]).includes("copied before sync"));
    a.ws.terminate();
    b.ws.terminate();
  });

  test("runs a terminal with resizing and exit codes", async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal?device=mac-mini&cols=91&rows=33`, {
      headers: { Origin: origin },
    });
    let output = "";
    let exit: unknown;
    ws.on("message", (data, isBinary) => {
      if (isBinary) output += String(data);
      else exit = JSON.parse(String(data));
    });
    const until = async (pattern: RegExp) => {
      while (!pattern.test(output)) await once(ws, "message");
    };
    const input = (data: string) => ws.send(JSON.stringify({ type: "input", data }));
    await once(ws, "open");
    input("stty size\r");
    await until(/33 91/);
    ws.send(JSON.stringify({ type: "resize", cols: 120, rows: 40 }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    input("stty size\r");
    await until(/40 120/);
    // None of these may bring the server down.
    for (const message of ["null", "[]", "{", '{"type":"resize","cols":{"toString":1},"rows":null}'])
      ws.send(message);
    input("stty size\r");
    input("exit 7\r");
    await once(ws, "close");
    assert.deepEqual(exit, { type: "exit", code: 7 });
  });

  test("starts in a folder without running its name", async () => {
    const folder = join(root, "docs", "a b;$(touch pwned)'");
    await mkdir(folder);
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws/terminal?device=mac-mini&folder=${encodeURIComponent(folder)}`,
      { headers: { Origin: origin } },
    );
    let output = "";
    ws.on("message", (data, isBinary) => {
      if (isBinary) output += String(data);
    });
    await once(ws, "open");
    ws.send(JSON.stringify({ type: "input", data: "ls -id . | tr -d ' .'; exit\r" }));
    await once(ws, "close");
    assert.ok(output.includes(String((await stat(folder)).ino)));
    assert.deepEqual(await readdir(folder), []);
    await rm(folder, { recursive: true });
  });

  test("moves clipboard text once, without keeping it", async () => {
    const url = `${origin}/api/mac-clipboard`;
    const post = (body: object, headers: Record<string, string> = { Origin: origin }) =>
      fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
    const get = async (query = "") => (await fetch(`${url}?device=mac-mini${query}`)).json();
    const before = pasteboard.text;
    pasteboard.secret = false;
    assert.equal((await post({ deviceId: "mac-mini", text: "direct", concealed: true })).status, 200);
    assert.deepEqual([pasteboard.text, pasteboard.markedConcealed], ["direct", true]);
    assert.deepEqual(await get(), { text: "direct", concealed: false });
    pasteboard.secret = true;
    assert.deepEqual(await get(), { text: null, concealed: true });
    assert.deepEqual(await get("&concealed=1"), { text: "direct", concealed: true });
    assert.ok(!(await (await fetch(`${origin}/api/clipboard`)).text()).includes("direct"));
    assert.equal((await post({ deviceId: "mac-mini", text: "", concealed: false })).status, 400);
    assert.equal((await post({ deviceId: "mac-mini", text: "x" })).status, 400);
    assert.equal((await post({ deviceId: "iphone", text: "x", concealed: false })).status, 400);
    assert.equal(
      (await post({ deviceId: "mac-mini", text: "x".repeat(1024 * 1024 + 1), concealed: false })).status,
      413,
    );
    assert.equal((await post({ deviceId: "mac-mini", text: "x", concealed: false }, {})).status, 403);
    Object.assign(pasteboard, { text: before, secret: false });
  });

  test("reports traffic without addresses", async () => {
    const text = await (await fetch(`${origin}/api/traffic`)).text();
    const traffic = JSON.parse(text) as TrafficState;
    assert.equal(traffic.devices.length, traffic.available ? 4 : 0);
    assert.doesNotMatch(text, /ts\.net|\d+\.\d+\.\d+\.\d+/);
  });

  test("answers without T3 Code and lists services", async () => {
    const t3 = (await (await fetch(`${origin}/api/t3`)).json()) as T3State;
    assert.deepEqual(t3.threads, []);
    const services = await fetch(`${origin}/api/services`);
    assert.equal(services.status, 200);
    assert.ok(Array.isArray(await services.json()));
    assert.equal((await raw("/api/services", { Origin: origin }, "POST")).status, 404);
  });
});
