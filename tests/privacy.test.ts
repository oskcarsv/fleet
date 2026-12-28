import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const repo = join(import.meta.dirname, "..");

/** The repository may become public, so it names no real machine or person. */
const FORBIDDEN: [string, RegExp][] = [
  ["a home folder", /\/(?:Users|home)\/(?!<you>|you\b|ab?\b|\$)[\w.-]+/g],
  ["a real tailnet name", /[\w-]+\.(?!tailnet\.|tail0+1\.)[\w-]+\.ts\.net/g],
  [
    "a real Tailscale address",
    /\b100\.(?!64\.|100\.100\.100\b|127\.255\.)(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+\b/g,
  ],
  // Locally administered examples start with 02:00:00.
  [
    "a network address",
    /\b(?!02:00:00:|01:00:5e:|aa:bb:cc:|ff:ff:ff:|00:00:00:)(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/gi,
  ],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  [
    "an access token",
    /\b(?:tskey-[a-z]+-\w{8,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|sk-[\w-]{20,}|AKIA[A-Z0-9]{16})/g,
  ],
];

test("tracked files hold no personal data or secrets", () => {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: repo,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
  assert.ok(files.length > 30);
  const found: string[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(join(repo, file), "utf8");
    } catch {
      continue; // Deleted, but not yet committed.
    }
    for (const [what, pattern] of FORBIDDEN) {
      for (const match of text.match(pattern) ?? []) found.push(`${file}: ${what}: ${match}`);
    }
  }
  assert.deepEqual(found, []);
});
