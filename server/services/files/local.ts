import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, open, readdir, rename, rm, stat, type FileHandle } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { FileEntry, FleetDevice } from "../../../shared/types.ts";
import { config } from "../../lib/config.ts";
import { HttpError, fileError } from "../../lib/errors.ts";
import { resolveJailedPath } from "../../security/path-jail.ts";
import { contentHeaders, parseRange } from "./content.ts";
import { atMost, bodyOf, exactly } from "./limits.ts";
import { fileEntry, fileListing, type FileStore, type Upload } from "./store.ts";

/**
 * Paths are resolved before they are opened, so a symlink in any part of one
 * was put there in between. macOS can refuse that (O_NOFOLLOW_ANY, which Node
 * does not name); other systems check the last part only.
 */
const NO_LINKS = process.platform === "darwin" ? 0x20000000 : constants.O_NOFOLLOW;

const jailed = (requested: string | undefined) => resolveJailedPath(config.filesRoot, requested);

/** The files of the Mac that runs Fleet. */
export function localFiles(device: FleetDevice): FileStore {
  return {
    async list(requested) {
      try {
        const root = await jailed(undefined);
        const path = await jailed(requested);
        const names = await readdir(path);
        const entries = await Promise.all(names.map((name) => describe(join(path, name))));
        if ((await jailed(path)) !== path) throw new HttpError("Not found", "not_found", 404); // Replaced meanwhile.
        return fileListing(
          device,
          root,
          path,
          entries.filter((entry) => entry !== null),
        );
      } catch (error) {
        throw fileError(error);
      }
    },

    async send(req, res, requested, download) {
      let file: FileHandle;
      let path: string;
      try {
        path = await jailed(requested);
        // O_NONBLOCK keeps named pipes from hanging the open.
        file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | NO_LINKS);
      } catch (error) {
        throw fileError(error);
      }
      try {
        await sendOpenFile(req, res, file, contentHeaders(basename(path), download));
      } finally {
        await file.close();
      }
    },

    async receive(req, upload) {
      try {
        return await saveUpload(req, upload);
      } catch (error) {
        throw fileError(error);
      }
    },
  };
}

async function describe(path: string): Promise<FileEntry | null> {
  try {
    let info = await lstat(path);
    if (info.isSymbolicLink()) {
      // Links that leave the root are listed, but reveal nothing about the target.
      const target = await jailed(path).catch(() => null);
      if (target) info = await stat(target);
    }
    return fileEntry(path, info.isDirectory(), info.size, info.mtimeMs);
  } catch {
    return null; // Deleted since readdir, or not readable.
  }
}

async function sendOpenFile(
  req: IncomingMessage,
  res: ServerResponse,
  file: FileHandle,
  headers: Record<string, string>,
): Promise<void> {
  const info = await file.stat();
  if (!info.isFile()) throw new HttpError("Not a regular file", "not_a_file", 400);
  const range = parseRange(req.headers.range, info.size);
  if (range === "invalid") {
    res.writeHead(416, { "Content-Range": `bytes */${info.size}` }).end();
    return;
  }
  const { start, end } = range ?? { start: 0, end: info.size - 1 };
  res.writeHead(range ? 206 : 200, {
    ...headers,
    "Accept-Ranges": "bytes",
    "Content-Length": end - start + 1,
    ...(range && { "Content-Range": `bytes ${start}-${end}/${info.size}` }),
  });
  if (req.method === "HEAD" || info.size === 0) res.end();
  else await pipeline(file.createReadStream({ start, end, autoClose: false }), exactly(end - start + 1), res);
}

async function saveUpload(req: IncomingMessage, { directory, name, overwrite }: Upload): Promise<FileEntry> {
  const parent = await jailed(directory);
  if (!(await stat(parent)).isDirectory()) throw new HttpError("Not a folder", "not_a_directory", 400);
  const target = join(parent, name);
  const existing = await lstat(target).catch(() => null);
  if (existing && !overwrite) {
    throw new HttpError("A file with this name already exists", "file_exists", 409);
  }
  // Written next to the target, so that a broken upload never replaces it.
  const partial = join(parent, `.fleet-upload-${randomUUID()}`);
  const { O_WRONLY, O_CREAT, O_EXCL } = constants;
  const file = await open(partial, O_WRONLY | O_CREAT | O_EXCL | NO_LINKS, existing ? 0o600 : 0o644);
  try {
    // A private file stays private, and a script can still be run.
    if (existing) await file.chmod(existing.isFile() ? existing.mode & 0o777 : 0o644);
    await pipeline(bodyOf(req), atMost(config.maxUploadBytes), file.createWriteStream()); // Also closes it.
    const info = await lstat(partial);
    if (overwrite) await rename(partial, target);
    else await link(partial, target); // Unlike rename, fails if the target appeared.
    return fileEntry(target, false, info.size, info.mtimeMs);
  } finally {
    await rm(partial, { force: true });
  }
}
