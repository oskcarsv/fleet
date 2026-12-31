import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { until } from "../server/lib/exec.ts";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const OPS_DIR = path.join(REPO_ROOT, "ops");
const PLIST_PATH = path.join(OPS_DIR, "com.fleet.dashboard.plist");
const LAUNCHD_SCRIPT = path.join(OPS_DIR, "install-launchd.sh");
const SERVE_SCRIPT = path.join(OPS_DIR, "tailscale-serve.sh");
const DEV_SCRIPT = path.join(OPS_DIR, "dev.mjs");
const CHECKLIST_PATH = path.join(OPS_DIR, "SECURITY_CHECKLIST.md");

describe("ops artifacts and scripts", () => {
  it("passes plutil -lint on the LaunchAgent plist template", async () => {
    if (process.platform !== "darwin") {
      return;
    }
    const { stdout } = await execFileAsync("plutil", ["-lint", PLIST_PATH]);
    assert.match(stdout, /OK/);
  });

  it("contains required neutral LaunchAgent keys and environment settings", async () => {
    const plist = await fs.readFile(PLIST_PATH, "utf8");
    assert.match(plist, /<string>com\.fleet\.dashboard<\/string>/);
    assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
    assert.match(plist, /<key>KeepAlive<\/key>\s*<true\/>/);
    assert.match(plist, /<key>ThrottleInterval<\/key>\s*<integer>\d+<\/integer>/);
    assert.match(plist, /<key>ProcessType<\/key>\s*<string>(Interactive|Standard)<\/string>/);
    assert.match(plist, /<key>LANG<\/key>\s*<string>en_US\.UTF-8<\/string>/);
    assert.ok(plist.includes("/opt/homebrew/bin"));
    assert.ok(plist.includes("/usr/local/bin"));
    assert.ok(plist.includes("/usr/bin"));
    assert.ok(plist.includes("/usr/sbin"));
    assert.ok(plist.includes("__NODE_BIN__"));
    assert.ok(plist.includes("__REPO_DIR__"));
    assert.ok(plist.includes("__LOG_DIR__"));
  });

  it("passes bash -n syntax check and has executable bits on shell scripts", async () => {
    for (const script of [LAUNCHD_SCRIPT, SERVE_SCRIPT]) {
      await execFileAsync("/bin/bash", ["-n", script]);
      const stat = await fs.stat(script);
      assert.notEqual(stat.mode & 0o111, 0, `${path.basename(script)} must be executable`);
      const source = await fs.readFile(script, "utf8");
      assert.match(source, /set -euo pipefail/);
    }
  });

  it("never invokes 0.0.0.0, tailscale funnel, tailscale serve reset, or sudo in ops scripts", async () => {
    for (const file of [PLIST_PATH, LAUNCHD_SCRIPT, SERVE_SCRIPT, DEV_SCRIPT]) {
      const content = await fs.readFile(file, "utf8");
      assert.equal(content.includes("0.0.0.0"), false, `${path.basename(file)} must not reference 0.0.0.0`);
      assert.equal(
        /\btailscale\b[^\n]*\bfunnel\b/i.test(content),
        false,
        `${path.basename(file)} must not invoke tailscale funnel`,
      );
      assert.equal(
        /\bserve\b[^\n]*\breset\b/i.test(content),
        false,
        `${path.basename(file)} must not invoke tailscale serve reset`,
      );
      assert.equal(/\bsudo\b/.test(content), false, `${path.basename(file)} must not invoke sudo`);
    }
  });

  it("uses neutral Fleet naming in package manifests and plist identifier", async () => {
    const rootPkg = JSON.parse(await fs.readFile(path.join(REPO_ROOT, "package.json"), "utf8")) as {
      name: string;
    };
    const serverPkg = JSON.parse(
      await fs.readFile(path.join(REPO_ROOT, "server", "package.json"), "utf8"),
    ) as { name: string };
    const clientPkg = JSON.parse(
      await fs.readFile(path.join(REPO_ROOT, "client", "package.json"), "utf8"),
    ) as { name: string };
    const plist = await fs.readFile(PLIST_PATH, "utf8");
    const checklist = await fs.readFile(CHECKLIST_PATH, "utf8");

    assert.equal(rootPkg.name, "fleet");
    assert.equal(serverPkg.name, "fleet-server");
    assert.equal(clientPkg.name, "fleet-client");
    assert.match(plist, /<key>Label<\/key>\s*<string>com\.fleet\.dashboard<\/string>/);
    assert.ok(checklist.includes("FLEET_FILES_ROOT"));
    assert.ok(checklist.includes("FLEET_HOST"));
    assert.ok(checklist.includes("lsof"));
    assert.ok(checklist.includes("curl"));
  });

  it("refuses to overwrite or disable another service's port in tailscale-serve.sh", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "fleet-ts-mock-"));
    try {
      const logFile = path.join(tmpDir, "calls.log");
      const mockTailscale = path.join(tmpDir, "tailscale");

      // Mock tailscale where port 443 serves another app and port 8443 is free.
      const mockScript = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${logFile}"
if [ "$1" = "serve" ] && [ "\${2:-}" = "status" ] && [ "\${3:-}" = "--json" ]; then
  cat <<'JSON'
{
  "TCP": {
    "443": { "HTTPS": true }
  },
  "Web": {
    "demo-mac-mini.tail00001.ts.net:443": {
      "Handlers": {
        "/": { "Proxy": "http://127.0.0.1:3000" }
      }
    }
  }
}
JSON
  exit 0
fi
if [ "$1" = "status" ] && [ "\${2:-}" = "--json" ]; then
  echo '{"Self":{"DNSName":"demo-mac-mini.tail00001.ts.net."}}'
  exit 0
fi
exit 0
`;
      await fs.writeFile(mockTailscale, mockScript, { mode: 0o755 });

      // 1. Enabling on port 443 (already occupied by port 3000) must fail without modifying serve.
      await assert.rejects(
        () =>
          execFileAsync("/bin/bash", [SERVE_SCRIPT, "enable"], {
            env: {
              ...process.env,
              FLEET_TAILSCALE_BIN: mockTailscale,
              FLEET_HTTPS_PORT: "443",
            },
          }),
        /already serving another target/,
      );

      // 2. Disabling port 443 (owned by another app) must also refuse.
      await assert.rejects(
        () =>
          execFileAsync("/bin/bash", [SERVE_SCRIPT, "disable"], {
            env: {
              ...process.env,
              FLEET_TAILSCALE_BIN: mockTailscale,
              FLEET_HTTPS_PORT: "443",
            },
          }),
        /serves a different target/,
      );

      // 3. Enabling on default port 8443 succeeds and prints the HTTPS URL.
      const { stdout } = await execFileAsync("/bin/bash", [SERVE_SCRIPT, "enable"], {
        env: {
          ...process.env,
          FLEET_TAILSCALE_BIN: mockTailscale,
        },
      });
      assert.match(stdout, /https:\/\/demo-mac-mini\.tail00001\.ts\.net:8443/);

      const calls = await fs.readFile(logFile, "utf8");
      assert.match(calls, /serve --bg --https=8443 http:\/\/127\.0\.0\.1:4848/);
      assert.equal(calls.includes("--https=443"), false);
      assert.equal(calls.includes("reset"), false);

      // 4. When port 8443 is serving Fleet, disable turns off ONLY port 8443.
      const mockFleetServed = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${logFile}"
if [ "$1" = "serve" ] && [ "\${2:-}" = "status" ] && [ "\${3:-}" = "--json" ]; then
  cat <<'JSON'
{
  "TCP": {
    "443": { "HTTPS": true },
    "8443": { "HTTPS": true }
  },
  "Web": {
    "demo-mac-mini.tail00001.ts.net:443": {
      "Handlers": {
        "/": { "Proxy": "http://127.0.0.1:3000" }
      }
    },
    "demo-mac-mini.tail00001.ts.net:8443": {
      "Handlers": {
        "/": { "Proxy": "http://127.0.0.1:4848" }
      }
    }
  }
}
JSON
  exit 0
fi
exit 0
`;
      await fs.writeFile(mockTailscale, mockFleetServed, { mode: 0o755 });
      await execFileAsync("/bin/bash", [SERVE_SCRIPT, "disable"], {
        env: {
          ...process.env,
          FLEET_TAILSCALE_BIN: mockTailscale,
        },
      });
      const allCalls = await fs.readFile(logFile, "utf8");
      assert.match(allCalls, /serve --https=8443 off/);
      assert.equal(allCalls.includes("--https=443"), false);
      assert.equal(allCalls.includes("reset"), false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("ends both development servers when the terminal window closes", async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), "fleet-dev-"));
    try {
      await fs.writeFile(path.join(folder, "npm"), '#!/bin/sh\necho "pid $$."\nexec sleep 63\n', {
        mode: 0o755,
      });
      const child = spawn(process.execPath, [DEV_SCRIPT], {
        env: { ...process.env, PATH: `${folder}:${process.env.PATH}` },
        stdio: ["ignore", "pipe", "inherit"],
      });
      let output = "";
      child.stdout.on("data", (chunk: Buffer) => (output += chunk));
      const pids = () => [...output.matchAll(/pid (\d+)\./g)].map((match) => Number(match[1]));
      await until(() => pids().length === 2, 5000);
      child.kill("SIGHUP");
      const alive = () =>
        pids().filter((pid) => {
          try {
            return process.kill(pid, 0);
          } catch {
            return false;
          }
        });
      await until(() => alive().length === 0, 3000);
      const left = alive();
      for (const pid of left) process.kill(pid);
      assert.equal(pids().length, 2);
      assert.deepEqual(left, []);
    } finally {
      await fs.rm(folder, { recursive: true, force: true });
    }
  });
});
