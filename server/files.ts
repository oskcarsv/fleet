import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, createWriteStream } from "node:fs";
import { link, lstat, open, readdir, rename, rm, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FileEntry, FileListing, FleetDevice } from "../shared/types.ts";
import { SecurityError, resolveJailedPath, sanitizeFilename } from "../shared/security.ts";
import { config } from "./config.ts";
import { REMOTE_PATH, runOn, shellQuote, sshArgs, sshError } from "./exec.ts";

const TEXT = "text/plain; charset=utf-8";
const MIME: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".webp": "image/webp", ".avif": "image/avif", ".heic": "image/heic", ".bmp": "image/bmp",
  ".ico": "image/x-icon", ".svg": "image/svg+xml", ".pdf": "application/pdf",
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".m4a": "audio/mp4",
  ".wav": "audio/wav", ".zip": "application/zip",
};
for (const extension of (
  "txt md markdown log csv tsv json jsonl yaml yml toml ini conf cfg env xml html htm css scss less " +
  "js mjs cjs jsx ts mts cts tsx py rb go rs swift kt java c h cc cpp hpp m mm cs php pl lua sh bash " +
  "zsh fish sql graphql proto vue svelte astro plist lock diff patch tex r dart ex exs erl hs scala"
).split(" ")) MIME[`.${extension}`] = TEXT;
const TEXT_NAMES = /^(\.[\w-]+(rc|ignore|config|profile|env|attributes)|\.env.*|makefile|dockerfile|gemfile|rakefile|procfile|license|readme|brewfile)$/i;

export function mimeType(name: string): string {
  return MIME[extname(name).toLowerCase()] ?? (TEXT_NAMES.test(name) ? TEXT : "application/octet-stream");
}

function fileError(error: unknown): unknown {
  switch ((error as NodeJS.ErrnoException).code) {
    case "ENOENT": return new SecurityError("Not found", "not_found", 404);
    case "ENOTDIR": return new SecurityError("Not a folder", "not_a_directory", 400);
    case "EACCES": return new SecurityError("Permission denied", "permission_denied", 403);
    case "EPERM":
      return new SecurityError(
        "macOS blocked access to this location. Allow it under Privacy & Security.",
        "permission_denied",
        403,
      );
    case "EEXIST":
    case "EISDIR":
    case "ENOTEMPTY": return new SecurityError("A file with this name already exists", "file_exists", 409);
    case "ENOSPC": return new SecurityError("The disk is full", "disk_full", 507);
    default: return error;
  }
}

function entry(path: string, isDirectory: boolean, size: number, modified: number): FileEntry {
  const name = basename(path);
  return {
    name,
    path,
    isDirectory,
    sizeBytes: isDirectory ? 0 : size,
    modifiedAt: new Date(modified).toISOString(),
    ...(!isDirectory && { mimeType: mimeType(name) }),
  };
}

function listing(device: FleetDevice, root: string, path: string, entries: FileEntry[]): FileListing {
  return { deviceId: device.id, root, path, parent: path === root ? null : dirname(path), entries };
}

export async function listFiles(device: FleetDevice, requested: string | undefined): Promise<FileListing> {
  if (!device.isHost) return listRemote(device, requested);
  try {
    const root = await resolveJailedPath(config.filesRoot, undefined);
    const path = await resolveJailedPath(config.filesRoot, requested);
    const names = await readdir(path);
    const entries = await Promise.all(
      names.map(async (name) => {
        const full = join(path, name);
        try {
          let info = await lstat(full);
          if (info.isSymbolicLink()) {
            // Links that leave the root are listed, but reveal nothing about the target.
            const target = await resolveJailedPath(config.filesRoot, full).catch(() => null);
            if (target) info = await stat(target);
          }
          return entry(full, info.isDirectory(), info.size, info.mtimeMs);
        } catch {
          return null; // Deleted since readdir, or not readable.
        }
      }),
    );
    return listing(device, root, path, entries.filter((e) => e !== null));
  } catch (error) {
    throw fileError(error);
  }
}

/** A folder on the host in which the terminal may start, checked by the path jail. */
export async function hostFolder(requested: string): Promise<string> {
  if (!isAbsolute(requested)) throw new SecurityError("Path must be absolute", "path_forbidden", 403);
  try {
    const path = await resolveJailedPath(config.filesRoot, requested);
    if (!(await stat(path)).isDirectory()) {
      throw new SecurityError("Not a folder", "not_a_directory", 400);
    }
    return path;
  } catch (error) {
    throw fileError(error);
  }
}

export async function openableFolder(path: string | null): Promise<string | null> {
  return path ? hostFolder(path).catch(() => null) : null;
}

/* ---- Other Mac, over SSH ------------------------------------------------- */

/** Sets $root and $p, or exits: 44 missing, 43 outside the jail. */
function jailScript(requested: string | undefined): string {
  if (requested?.includes("\0")) throw new SecurityError("Invalid path", "path_forbidden", 403);
  const root = config.remoteFilesRoot ? shellQuote(config.remoteFilesRoot) : '"$HOME"';
  return `root=$(realpath ${root}) || exit 44
req=${shellQuote(requested ?? "")}
case "$req" in "") req=$root;; /*) ;; *) req=$root/$req;; esac
p=$(realpath "$req" 2>/dev/null) || exit 44
case "$p/" in "\${root%/}/"*) ;; *) exit 43;; esac
`;
}

function checkRemote(device: FleetDevice, code: number | null, stderr = ""): void {
  if (code === 0) return;
  if (code === 255) throw sshError(device, stderr);
  if (code === 43) throw new SecurityError("Path is outside the allowed folder", "path_forbidden", 403);
  if (code === 44) throw new SecurityError("Not found", "not_found", 404);
  if (code === 45) throw new SecurityError("Not a folder", "not_a_directory", 400);
  if (code === 46) throw new SecurityError("Not a regular file", "not_a_file", 400);
  if (code === 47) throw new SecurityError("A file with this name already exists", "file_exists", 409);
  if (code === 48) throw new SecurityError("Upload was incomplete", "upload_incomplete", 400);
  if (/not permitted|denied/i.test(stderr)) {
    throw new SecurityError(`Permission denied on ${device.name}`, "permission_denied", 403);
  }
  throw new SecurityError(`File access failed on ${device.name}`, "remote_failed", 502);
}

export function parseRemoteEntries(output: string): FileEntry[] {
  const entries: FileEntry[] = [];
  for (const record of output.split(/^(?=@@[^\n|]*\|\d+\|\d+\|\/)/m)) {
    const match = /^@@([^|]*)\|(\d+)\|(\d+)\|([\s\S]*)\n$/.exec(record);
    if (match) {
      entries.push(entry(match[4]!, match[1] === "Directory", Number(match[2]), Number(match[3]) * 1000));
    }
  }
  return entries;
}

async function listRemote(device: FleetDevice, requested: string | undefined): Promise<FileListing> {
  const result = await runOn(
    device,
    `${jailScript(requested)}[ -d "$p" ] || exit 45
printf '%s\\000%s\\000' "$root" "$p"
cd "$p" || exit 1
find "$p" -mindepth 1 -maxdepth 1 -exec stat -L -f '@@%HT|%z|%m|%N' {} +
exit 0`,
    20_000,
  );
  checkRemote(device, result.code, result.stderr);
  const [root = "", path = "", rest = ""] = result.stdout.split("\0");
  return listing(device, root, path, parseRemoteEntries(rest));
}

/* ---- Download ------------------------------------------------------------ */

function contentHeaders(name: string, download: boolean): Record<string, string> {
  const type = mimeType(name);
  const headers: Record<string, string> = {
    "Content-Type": type,
    "Content-Disposition":
      `${download ? "attachment" : "inline"}; filename*=UTF-8''` +
      encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`),
    "Cache-Control": "private, no-store",
  };
  // A stored SVG must never run script on Fleet's origin, which can open
  // terminals. Browsers' PDF viewers do not work inside a sandbox.
  if (type !== "application/pdf") {
    headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
  }
  return headers;
}

export function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | "invalid" | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start > end || start >= size ? "invalid" : { start, end };
}

export async function sendFile(
  req: IncomingMessage,
  res: ServerResponse,
  device: FleetDevice,
  requested: string,
  download: boolean,
): Promise<void> {
  if (!device.isHost) return sendRemote(req, res, device, requested, download);
  let file;
  let path: string;
  try {
    path = await resolveJailedPath(config.filesRoot, requested);
    // The path is already resolved, so a symlink here means it was swapped.
    // O_NONBLOCK keeps named pipes from hanging the open.
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    throw fileError(error);
  }
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new SecurityError("Not a regular file", "not_a_file", 400);
    const headers = { ...contentHeaders(basename(path), download), "Accept-Ranges": "bytes" };
    const range = parseRange(req.headers.range, info.size);
    if (range === "invalid") {
      res.writeHead(416, { "Content-Range": `bytes */${info.size}` }).end();
      return;
    }
    const { start, end } = range ?? { start: 0, end: info.size - 1 };
    res.writeHead(range ? 206 : 200, {
      ...headers,
      "Content-Length": end - start + 1,
      ...(range && { "Content-Range": `bytes ${start}-${end}/${info.size}` }),
    });
    if (req.method === "HEAD" || info.size === 0) res.end();
    else await pipeline(file.createReadStream({ start, end, autoClose: false }), res);
  } finally {
    await file.close();
  }
}

async function sendRemote(
  req: IncomingMessage,
  res: ServerResponse,
  device: FleetDevice,
  requested: string,
  download: boolean,
): Promise<void> {
  const jail = `${jailScript(requested)}[ -f "$p" ] || exit 46\n`;
  const info = await runOn(device, `${jail}stat -f '%z|%N' "$p"`);
  checkRemote(device, info.code, info.stderr);
  const [size, path] = [Number(info.stdout.split("|")[0]), info.stdout.slice(info.stdout.indexOf("|") + 1, -1)];
  const headers = { ...contentHeaders(basename(path), download), "Content-Length": size };
  if (req.method === "HEAD" || size === 0) {
    res.writeHead(200, headers).end();
    return;
  }
  // head keeps a file that is growing from overrunning Content-Length.
  const script = `${REMOTE_PATH}${jail}exec head -c ${size} "$p"`;
  const child = spawn("ssh", [...sshArgs(device), `/bin/sh -c ${shellQuote(script)}`], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  child.on("error", () => res.destroy());
  res.on("close", () => child.kill());
  res.writeHead(200, headers);
  await pipeline(child.stdout, res);
}

/* ---- Upload -------------------------------------------------------------- */

function byteLimit(): Transform {
  let received = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      if (received > config.maxUploadBytes) {
        callback(new SecurityError("File is too large", "file_too_large", 413));
      } else callback(null, chunk);
    },
  });
}

export async function receiveFile(
  req: IncomingMessage,
  device: FleetDevice,
  directory: string,
  rawName: string,
  overwrite: boolean,
): Promise<FileEntry> {
  const name = sanitizeFilename(rawName);
  if (Number(req.headers["content-length"] ?? 0) > config.maxUploadBytes) {
    throw new SecurityError("File is too large", "file_too_large", 413);
  }
  if (!device.isHost) return receiveRemote(req, device, directory, name, overwrite);
  let temporary: string | null = null;
  try {
    const parent = await resolveJailedPath(config.filesRoot, directory);
    if (!(await stat(parent)).isDirectory()) {
      throw new SecurityError("Not a folder", "not_a_directory", 400);
    }
    const target = join(parent, name);
    if (!overwrite && (await lstat(target).catch(() => null))) {
      throw new SecurityError("A file with this name already exists", "file_exists", 409);
    }
    // Written next to the target, so that a broken upload never replaces it.
    const partial = join(parent, `.fleet-upload-${randomUUID()}`);
    const output = createWriteStream(partial, { flags: "wx", mode: 0o644 });
    temporary = partial;
    await pipeline(req, byteLimit(), output);
    if (overwrite) await rename(partial, target);
    else await link(partial, target); // Unlike rename, fails if the target appeared.
    const info = await stat(target);
    return entry(target, false, info.size, info.mtimeMs);
  } catch (error) {
    throw fileError(error);
  } finally {
    if (temporary) await rm(temporary, { force: true });
  }
}

async function receiveRemote(
  req: IncomingMessage,
  device: FleetDevice,
  directory: string,
  name: string,
  overwrite: boolean,
): Promise<FileEntry> {
  const size = Number(req.headers["content-length"]);
  if (!Number.isInteger(size)) {
    throw new SecurityError("Content-Length is required", "length_required", 411);
  }
  // A dropped connection looks like a normal end of input to the remote shell,
  // so it compares the size before putting the file in place.
  const script = `${REMOTE_PATH}${jailScript(directory)}[ -d "$p" ] || exit 45
target="\${p%/}/"${shellQuote(name)}
[ -d "$target" ] && exit 47
${overwrite ? "" : '{ [ -e "$target" ] || [ -L "$target" ]; } && exit 47'}
tmp="\${p%/}/.fleet-upload-${randomUUID()}"
trap 'rm -f "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
cat > "$tmp" || exit 1
[ "$(stat -f %z "$tmp")" -eq ${size} ] || exit 48
${overwrite ? 'mv -f "$tmp" "$target"' : 'ln "$tmp" "$target" 2>/dev/null || exit 47'} || exit 1
stat -f '@@%HT|%z|%m|%N' "$target"`;
  const child = spawn("ssh", [...sshArgs(device), `/bin/sh -c ${shellQuote(script)}`]);
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const exited = new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  // The exit code says more than the broken pipe that an early exit causes.
  const [code] = await Promise.all([exited, pipeline(req, child.stdin).catch(() => {})]);
  checkRemote(device, code, stderr);
  const [saved] = parseRemoteEntries(stdout);
  if (!saved) throw new SecurityError(`Upload to ${device.name} failed`, "remote_failed", 502);
  return saved;
}
