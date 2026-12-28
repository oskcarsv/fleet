import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  isAllowedBindAddress,
  isAllowedClientIp,
  isInsideRoot,
  isLoopbackIp,
  isTailscaleIp,
  normalizeIp,
  resolveJailedPath,
  sanitizeFilename,
  SecurityError,
} from "../shared/security.ts";

function assertSecurityError(
  err: unknown,
  expectedCode: string,
  expectedStatus: number,
): boolean {
  assert.ok(err instanceof SecurityError, `Expected SecurityError, got ${String(err)}`);
  assert.equal(err.code, expectedCode);
  assert.equal(err.status, expectedStatus);
  return true;
}

describe("IP normalization and guards", () => {
  it("normalizes brackets, zone IDs, case, and IPv4-mapped IPv6 addresses", () => {
    assert.equal(normalizeIp(" 127.0.0.1 "), "127.0.0.1");
    assert.equal(normalizeIp("[::1]"), "::1");
    assert.equal(normalizeIp("[FD7A:115C:A1E0::1%utun4]"), "fd7a:115c:a1e0::1");
    assert.equal(normalizeIp("::ffff:100.64.0.1"), "100.64.0.1");
    assert.equal(normalizeIp("::FFFF:127.0.0.1"), "127.0.0.1");
    assert.equal(normalizeIp("[::ffff:100.127.255.255%lo0]"), "100.127.255.255");
    assert.equal(normalizeIp("0:0:0:0:0:ffff:100.64.1.2"), "100.64.1.2");
    assert.equal(normalizeIp("::ffff:6440:0001"), "100.64.0.1");
    assert.equal(normalizeIp("::ffff:7f00:0001"), "127.0.0.1");
  });

  it("enforces Tailscale IPv4 100.64.0.0/10 range boundaries", () => {
    assert.equal(isTailscaleIp("100.63.255.255"), false);
    assert.equal(isTailscaleIp("100.64.0.0"), true);
    assert.equal(isTailscaleIp("100.64.0.1"), true);
    assert.equal(isTailscaleIp("100.100.100.100"), true);
    assert.equal(isTailscaleIp("100.127.255.255"), true);
    assert.equal(isTailscaleIp("100.128.0.0"), false);
  });

  it("enforces Tailscale IPv6 fd7a:115c:a1e0::/48 range boundaries", () => {
    assert.equal(isTailscaleIp("fd7a:115c:a1df:ffff::1"), false);
    assert.equal(isTailscaleIp("fd7a:115c:a1e0::"), true);
    assert.equal(isTailscaleIp("fd7a:115c:a1e0::1"), true);
    assert.equal(isTailscaleIp("FD7A:115C:A1E0:ffff::42%utun3"), true);
    assert.equal(isTailscaleIp("fd7a:115c:a1e1::1"), false);
    assert.equal(isTailscaleIp("fe80::1"), false);
  });

  it("enforces loopback boundaries and mapped IPv6", () => {
    assert.equal(isLoopbackIp("126.255.255.255"), false);
    assert.equal(isLoopbackIp("127.0.0.0"), true);
    assert.equal(isLoopbackIp("127.0.0.1"), true);
    assert.equal(isLoopbackIp("127.255.255.255"), true);
    assert.equal(isLoopbackIp("128.0.0.0"), false);
    assert.equal(isLoopbackIp("::1"), true);
    assert.equal(isLoopbackIp("[::1]"), true);
    assert.equal(isLoopbackIp("0:0:0:0:0:0:0:1"), true);
    assert.equal(isLoopbackIp("::ffff:127.0.0.1"), true);
    assert.equal(isLoopbackIp("::ffff:100.64.0.1"), false);
  });

  it("handles mapped IPv6 and rejects junk in isAllowedClientIp", () => {
    assert.equal(isAllowedClientIp("::ffff:100.64.0.1"), true);
    assert.equal(isAllowedClientIp("::ffff:127.0.0.1"), true);
    assert.equal(isAllowedClientIp("::ffff:6440:0001"), true);
    assert.equal(isAllowedClientIp("::ffff:192.168.1.10"), false);
    assert.equal(isAllowedClientIp("::ffff:100.63.255.255"), false);
    assert.equal(isAllowedClientIp("::ffff:100.128.0.0"), false);

    assert.equal(isAllowedClientIp(undefined), false);
    assert.equal(isAllowedClientIp(""), false);
    assert.equal(isAllowedClientIp("not-an-ip"), false);
    assert.equal(isAllowedClientIp("100.64.0.256"), false);
    assert.equal(isAllowedClientIp("100.64.0.1:4848"), false);
    assert.equal(isAllowedClientIp("100.64.0.01"), false);
    assert.equal(isAllowedClientIp("localhost"), false);
    assert.equal(isAllowedClientIp("192.168.1.5"), false);
    assert.equal(isAllowedClientIp("10.0.0.1"), false);
    assert.equal(isAllowedClientIp("0.0.0.0"), false);
    assert.equal(isAllowedClientIp("::"), false);
  });

  it("enforces bind address guard", () => {
    assert.equal(isAllowedBindAddress("127.0.0.1"), true);
    assert.equal(isAllowedBindAddress("::1"), true);
    assert.equal(isAllowedBindAddress("100.64.0.1"), true);
    assert.equal(isAllowedBindAddress("100.127.255.254"), true);
    assert.equal(isAllowedBindAddress("fd7a:115c:a1e0::1"), true);

    assert.equal(isAllowedBindAddress("0.0.0.0"), false);
    assert.equal(isAllowedBindAddress("::"), false);
    assert.equal(isAllowedBindAddress(""), false);
    assert.equal(isAllowedBindAddress("localhost"), false);
    assert.equal(isAllowedBindAddress("example.ts.net"), false);
    assert.equal(isAllowedBindAddress("192.168.1.1"), false);
    assert.equal(isAllowedBindAddress("100.63.255.255"), false);
    assert.equal(isAllowedBindAddress("100.128.0.0"), false);
  });
});

describe("Path jail", () => {
  let baseDir: string;
  let jailRoot: string;
  let realJailRoot: string;
  let siblingDir: string;
  let outsideDir: string;

  before(async () => {
    baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "fleet-sec-"));
    jailRoot = path.join(baseDir, "jail");
    siblingDir = path.join(baseDir, "jail-sibling");
    outsideDir = path.join(baseDir, "outside");

    await fs.mkdir(path.join(jailRoot, "sub"), { recursive: true });
    await fs.mkdir(siblingDir, { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });

    await fs.writeFile(path.join(jailRoot, "hello.txt"), "hello", "utf8");
    await fs.writeFile(path.join(jailRoot, "sub", "nested.txt"), "nested", "utf8");
    await fs.writeFile(path.join(jailRoot, "%2e%2e"), "literal-encoded", "utf8");
    await fs.writeFile(path.join(siblingDir, "secret.txt"), "sibling-secret", "utf8");
    await fs.writeFile(path.join(outsideDir, "secret.txt"), "outside-secret", "utf8");

    // Symlinks for testing escapes, valid internal links, broken links, and loops.
    await fs.symlink(
      path.join(outsideDir, "secret.txt"),
      path.join(jailRoot, "escape-file"),
    );
    await fs.symlink(outsideDir, path.join(jailRoot, "escape-dir"));
    await fs.symlink(
      path.join(jailRoot, "sub", "nested.txt"),
      path.join(jailRoot, "inside-file-link"),
    );
    await fs.symlink(
      path.join(jailRoot, "sub"),
      path.join(jailRoot, "inside-dir-link"),
    );
    await fs.symlink(
      path.join(outsideDir, "does-not-exist.txt"),
      path.join(jailRoot, "broken-outside"),
    );
    await fs.symlink(
      path.join(jailRoot, "missing-inside-target.txt"),
      path.join(jailRoot, "broken-inside"),
    );
    await fs.symlink(
      path.join(jailRoot, "loop-b"),
      path.join(jailRoot, "loop-a"),
    );
    await fs.symlink(
      path.join(jailRoot, "loop-a"),
      path.join(jailRoot, "loop-b"),
    );

    realJailRoot = await fs.realpath(jailRoot);
  });

  after(async () => {
    if (baseDir) {
      await fs.rm(baseDir, { recursive: true, force: true });
    }
  });

  it("checks lexical containment without sibling-prefix confusion", () => {
    assert.equal(isInsideRoot("/home/a", "/home/a"), true);
    assert.equal(isInsideRoot("/home/a", "/home/a/file.txt"), true);
    assert.equal(isInsideRoot("/home/a/", "/home/a/..foo"), true);
    assert.equal(isInsideRoot("/home/a", "/home/ab"), false);
    assert.equal(isInsideRoot("/home/a", "/home/ab/file.txt"), false);
    assert.equal(isInsideRoot("/home/a", "/home/a/.."), false);
    assert.equal(isInsideRoot("/home/a", "/home/a/sub/../../ab"), false);
    assert.equal(isInsideRoot("relative", "/home/a"), false);
    assert.equal(isInsideRoot("/home/a", "relative"), false);
    assert.equal(isInsideRoot("/home/a", "/home/a/\0bad"), false);
  });

  it("returns real root for undefined or empty requested path", async () => {
    assert.equal(await resolveJailedPath(jailRoot, undefined), realJailRoot);
    assert.equal(await resolveJailedPath(jailRoot, ""), realJailRoot);
  });

  it("resolves valid relative, absolute, and internal symlink paths", async () => {
    assert.equal(
      await resolveJailedPath(jailRoot, "hello.txt"),
      path.join(realJailRoot, "hello.txt"),
    );
    assert.equal(
      await resolveJailedPath(jailRoot, path.join(jailRoot, "sub", "nested.txt")),
      path.join(realJailRoot, "sub", "nested.txt"),
    );
    assert.equal(
      await resolveJailedPath(jailRoot, path.join(realJailRoot, "sub", "nested.txt")),
      path.join(realJailRoot, "sub", "nested.txt"),
    );
    assert.equal(
      await resolveJailedPath(jailRoot, "inside-file-link"),
      path.join(realJailRoot, "sub", "nested.txt"),
    );
    assert.equal(
      await resolveJailedPath(jailRoot, "inside-dir-link/nested.txt"),
      path.join(realJailRoot, "sub", "nested.txt"),
    );
  });

  it("does not double-decode URL-encoded segments", async () => {
    assert.equal(
      await resolveJailedPath(jailRoot, "%2e%2e"),
      path.join(realJailRoot, "%2e%2e"),
    );
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "%2e%2e/outside/secret.txt"),
      (err: unknown) => assertSecurityError(err, "not_found", 404),
    );
  });

  it("blocks traversal, sibling prefix, and NUL bytes with 403", async () => {
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "../outside/secret.txt"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "sub/../../outside/secret.txt"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    await assert.rejects(
      () => resolveJailedPath(jailRoot, path.join(siblingDir, "secret.txt")),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "/etc/passwd"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "/etc/definitely-missing-file-fleet"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "hello.txt\0.png"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
  });

  it("blocks symlink escapes to files and directories without leaking outside existence", async () => {
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "escape-file"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "escape-file/child"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "escape-dir"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "escape-dir/secret.txt"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    // Missing leaf inside an escaped symlink dir must still return 403, not 404.
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "escape-dir/nonexistent.txt"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "escape-dir/a/b/nonexistent.txt"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
  });

  it("handles broken symlinks, symlink loops, and missing leaves inside the jail", async () => {
    // Broken symlink pointing outside must return 403 (never leak existence).
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "broken-outside"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    // Broken symlink pointing inside the jail returns 404.
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "broken-inside"),
      (err: unknown) => assertSecurityError(err, "not_found", 404),
    );
    // Symlink loop returns 403.
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "loop-a"),
      (err: unknown) => assertSecurityError(err, "path_forbidden", 403),
    );
    // Missing leaf inside jail returns 404.
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "missing.txt"),
      (err: unknown) => assertSecurityError(err, "not_found", 404),
    );
    await assert.rejects(
      () => resolveJailedPath(jailRoot, "sub/deep/missing.txt"),
      (err: unknown) => assertSecurityError(err, "not_found", 404),
    );
  });
});

describe("Filename sanitization", () => {
  it("keeps valid filenames including unicode, spaces, dotfiles, and 255-byte names", () => {
    assert.equal(sanitizeFilename("report.pdf"), "report.pdf");
    assert.equal(sanitizeFilename(".env"), ".env");
    assert.equal(sanitizeFilename(".gitignore"), ".gitignore");
    assert.equal(sanitizeFilename("..notes"), "..notes");
    assert.equal(sanitizeFilename("My Photo 2026 (1).heic"), "My Photo 2026 (1).heic");
    assert.equal(sanitizeFilename("日本語ファイル.txt"), "日本語ファイル.txt");
    assert.equal(sanitizeFilename("café ☕.md"), "café ☕.md");
    assert.equal(sanitizeFilename("a".repeat(255)), "a".repeat(255));
  });

  it("rejects empty, dot segments, separators, control chars, and >255 UTF-8 bytes", () => {
    const invalidNames = [
      "",
      ".",
      "..",
      "dir/file.txt",
      "dir\\file.txt",
      "/etc/passwd",
      "file\0.txt",
      "line\nbreak.txt",
      "carriage\rreturn.txt",
      "tab\tchar.txt",
      "ctrl\x1f.txt",
      "del\x7f.txt",
      "a".repeat(256),
      "é".repeat(128), // 128 chars = 256 UTF-8 bytes
    ];

    for (const bad of invalidNames) {
      assert.throws(
        () => sanitizeFilename(bad),
        (err: unknown) => assertSecurityError(err, "invalid_filename", 400),
        `Expected sanitizeFilename(${JSON.stringify(bad)}) to throw`,
      );
    }
  });
});
