import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, test } from "node:test";

const base = await realpath(await mkdtemp(join(tmpdir(), "fleet-services-")));
const root = join(base, "root");
const data = join(base, "t3", "userdata");
await mkdir(join(root, "app"), { recursive: true });
await mkdir(data, { recursive: true });
process.env.FLEET_FILES_ROOT = root;
process.env.FLEET_T3_HOME = join(base, "t3");
const { isSystemProgram, mergeServices, parseListeners } =
  await import("../server/collectors/local-services.ts");
const { findT3Url, identifyThread, readConversations, readT3, readThreads, threadStatus, threadUrl } =
  await import("../server/collectors/t3.ts");
const { parseServeStatus } = await import("../server/tailscale/serve.ts");

after(() => rm(base, { recursive: true, force: true }));

const HOST = "your-mac.tailnet.ts.net";
const status = {
  TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true }, 9000: { TCPForward: "127.0.0.1:22" } },
  Web: {
    [`${HOST}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3773" } } },
    [`${HOST}:8443`]: {
      Handlers: {
        "/": { Proxy: "http://localhost:4848" },
        "/docs": { Path: "/srv/docs" },
        "/nas": { Proxy: "http://192.0.2.1:8080" },
      },
    },
  },
  Foreground: {
    session: {
      TCP: { 10000: { HTTPS: true } },
      Web: { [`${HOST}:10000`]: { Handlers: { "/": { Proxy: "https+insecure://127.0.0.1:5173" } } } },
    },
  },
};

describe("services", () => {
  test("reads HTTPS routes, also those of a foreground serve", () => {
    assert.deepEqual(parseServeStatus(status), [
      { url: `https://${HOST}`, path: "/", port: 3773 },
      { url: `https://${HOST}:8443`, path: "/", port: 4848 },
      { url: `https://${HOST}:8443/docs`, path: "/docs", port: null },
      { url: `https://${HOST}:8443/nas`, path: "/nas", port: null },
      { url: `https://${HOST}:10000`, path: "/", port: 5173 },
    ]);
  });

  test("ignores an unusable serve status", () => {
    for (const raw of [
      null,
      "x",
      [],
      {},
      { Web: null },
      { Web: { bad: 1 } },
      { Web: { "a:1/<script>": {} } },
    ]) {
      assert.deepEqual(parseServeStatus(raw), []);
    }
  });

  test("counts a port on several addresses once", () => {
    const output =
      "p10\ncnode\nf20\nn127.0.0.1:4848\nf21\nn100.64.0.1:4848\np11\ncMy App\nf3\nn[::1]:5173\nf4\nn*:*\n";
    assert.deepEqual(parseListeners(output), [
      { pid: 10, port: 4848, process: "node" },
      { pid: 11, port: 5173, process: "My App" },
    ]);
  });

  test("recognizes parts of macOS", () => {
    assert.equal(
      isSystemProgram("/System/Library/CoreServices/ControlCenter.app/Contents/MacOS/ControlCenter"),
      true,
    );
    assert.equal(isSystemProgram("/usr/libexec/rapportd"), true);
    assert.equal(isSystemProgram("/opt/homebrew/bin/node"), false);
    assert.equal(isSystemProgram("node"), false);
  });

  test("merges routes and ports", () => {
    const open = [
      { pid: 1, port: 4848, process: "node" },
      { pid: 2, port: 8000, process: "Python" },
      { pid: 3, port: 49152, process: "helper" },
      { pid: 4, port: 2999, process: "helper" },
    ];
    const services = mergeServices(
      parseServeStatus(status).filter((route) => route.path === "/"),
      open,
      new Map([[1, "fleet"]]),
    );
    assert.deepEqual(
      services.map((s) => [s.name, s.process, s.port, s.url, s.localUrl]),
      [
        ["Port 3773", null, 3773, `https://${HOST}`, null],
        ["fleet", "node", 4848, `https://${HOST}:8443`, "http://localhost:4848"],
        ["Port 5173", null, 5173, `https://${HOST}:10000`, null],
        ["Python", "Python", 8000, null, "http://localhost:8000"],
      ],
    );
    assert.equal(new Set(services.map((s) => s.id)).size, services.length);
  });
});

describe("T3 Code", () => {
  test("prefers the served address, then the setting, then this Mac's name", () => {
    const routes = parseServeStatus(status);
    assert.equal(findT3Url(routes, 3773, "https://other.example", HOST), `https://${HOST}`);
    assert.equal(findT3Url(routes, null, null, HOST), `https://${HOST}`);
    assert.equal(findT3Url([], 3773, "https://other.example", HOST), "https://other.example");
    assert.equal(findT3Url([], 4000, null, HOST), `http://${HOST}:4000`);
    assert.equal(findT3Url([], null, null, HOST), null);
    assert.equal(findT3Url([], 4000, null, null), null);
  });

  test("builds thread links only from complete information", () => {
    assert.equal(threadUrl("https://t3.example", "env", "a:b%3A/c"), "https://t3.example/env/a%3Ab%253A%2Fc");
    assert.equal(threadUrl(null, "env", "a"), null);
    assert.equal(threadUrl("https://t3.example", null, "a"), null);
  });

  test("maps run states", () => {
    assert.equal(threadStatus("running", false), "running");
    assert.equal(threadStatus("running", true), "waiting");
    assert.equal(threadStatus("waiting", false), "waiting");
    assert.equal(threadStatus("failed", true), "failed");
    assert.equal(threadStatus("completed", true), "idle");
    assert.equal(threadStatus(null, false), "idle");
  });

  test("tells who runs a thread by its model, then by its agent", () => {
    assert.deepEqual(identifyThread("claudeAgent", "claude-opus-5-5"), {
      provider: "claude",
      agent: "Claude Code",
      model: "claude-opus-5-5",
    });
    assert.equal(identifyThread("cursor", "grok-4.7").provider, "grok");
    assert.equal(identifyThread("antigravity", "gemini-4").provider, "gemini");
    assert.equal(identifyThread("codex", "gpt-6").provider, "codex");
    assert.equal(identifyThread("cursor", "auto").provider, "cursor");
    assert.deepEqual(identifyThread("githubCopilot", "auto"), {
      provider: "copilot",
      agent: "GitHub Copilot",
      model: "auto",
    });
    assert.deepEqual(identifyThread("mine", null), { provider: "other", agent: "mine" });
    assert.deepEqual(identifyThread(null, null), { provider: "other" });
  });

  test("has no threads without a usable database", async () => {
    assert.deepEqual(readThreads(join(data, "missing.sqlite")), []);
    await writeFile(join(base, "broken.sqlite"), "not a database");
    assert.deepEqual(readThreads(join(base, "broken.sqlite")), []);
    new DatabaseSync(join(base, "other.sqlite")).close();
    assert.deepEqual(readThreads(join(base, "other.sqlite")), []);
    assert.equal(readConversations(join(base, "other.sqlite")).size, 0);
    assert.deepEqual((await readT3(null)).threads, []);
  });

  test("finds a running thread behind many newer ones", () => {
    const file = join(base, "many.sqlite");
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE projection_projects (project_id TEXT, title TEXT, workspace_root TEXT);
      CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, project_id TEXT, title TEXT,
        updated_at TEXT, archived_at TEXT, deleted_at TEXT, payload_json TEXT);
      CREATE TABLE orchestration_v2_projection_runs (thread_id TEXT, ordinal INTEGER, status TEXT);
      CREATE TABLE orchestration_v2_projection_runtime_requests (thread_id TEXT, resolved_at TEXT);
      INSERT INTO orchestration_v2_projection_runs VALUES ('live', 1, 'running');
      INSERT INTO orchestration_v2_projection_threads VALUES ('live', 'a', 'T', '2026-01-01', NULL, NULL, '{}');
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 250)
        INSERT INTO orchestration_v2_projection_threads
        SELECT 'idle-' || i, 'a', 'T', '2026-02-01', NULL, NULL, '{}' FROM n;`);
    db.close();
    assert.equal(readThreads(file)[0]?.id, "live");
  });

  test("lists running threads first and jails their folders", async () => {
    const db = new DatabaseSync(join(data, "statev2.sqlite"));
    db.exec(`
      CREATE TABLE projection_projects (project_id TEXT, title TEXT, workspace_root TEXT);
      CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, project_id TEXT, title TEXT,
        updated_at TEXT, archived_at TEXT, deleted_at TEXT, payload_json TEXT);
      CREATE TABLE orchestration_v2_projection_runs (thread_id TEXT, ordinal INTEGER, status TEXT);
      CREATE TABLE orchestration_v2_projection_runtime_requests (thread_id TEXT, resolved_at TEXT);
      INSERT INTO orchestration_v2_projection_runs VALUES ('live', 1, 'failed'), ('live', 2, 'running');
      INSERT INTO orchestration_v2_projection_threads VALUES
        ('new', 'out', 'Newest', '2026-01-03', NULL, NULL, '{}'),
        ('live', 'app', 'Working', '2026-01-01', NULL, NULL, '{"branch":"main",
          "modelSelection":{"instanceId":"claudeAgent","model":"claude-opus-5-5"},"activeProviderThreadId":"p1"}'),
        ('child', 'app', 'Child', '2026-01-04', NULL, NULL, '{"lineage":{"relationshipToParent":"subagent"}}'),
        ('gone', 'app', 'Deleted', '2026-01-04', NULL, '2026-01-04', '{}'),
        ('old', 'app', 'Archived', '2026-01-04', '2026-01-04', NULL, '{}');`);
    assert.equal(readThreads(join(data, "statev2.sqlite")).length, 2); // Works without the next table.
    db.exec(`
      CREATE TABLE orchestration_v2_projection_provider_threads (provider_thread_id TEXT, payload_json TEXT);
      INSERT INTO orchestration_v2_projection_provider_threads VALUES
        ('p1', '{"nativeThreadRef":{"nativeId":"conversation-1","strength":"strong"}}');`);
    db.prepare("INSERT INTO projection_projects VALUES ('app', 'App', ?), ('out', 'Outside', ?)").run(
      join(root, "app"),
      base,
    );
    db.close();
    await writeFile(join(data, "server-runtime.json"), '{"port":4123}');
    await writeFile(join(data, "environment-id"), "env-1\n");
    const { url, threads } = await readT3(HOST);
    assert.equal(url, `http://${HOST}:4123`);
    assert.deepEqual(threads, [
      {
        id: "live",
        title: "Working",
        project: "App",
        status: "running",
        agent: "Claude Code",
        model: "claude-opus-5-5",
        provider: "claude",
        conversation: "conversation-1",
        lastActiveAt: "2026-01-01",
        branch: "main",
        folder: join(root, "app"),
        url: `${url}/env-1/live`,
      },
      {
        id: "new",
        title: "Newest",
        project: "Outside",
        status: "idle",
        provider: "other",
        lastActiveAt: "2026-01-03",
        url: `${url}/env-1/new`,
      },
    ]);
  });
});
