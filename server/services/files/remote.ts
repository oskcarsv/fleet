import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { FileEntry, FleetDevice } from "../../../shared/types.ts";
import { config } from "../../lib/config.ts";
import { HttpError } from "../../lib/errors.ts";
import { hasPipes } from "../../lib/exec.ts";
import { runOn, sshError, sshShellArgs } from "../../lib/ssh.ts";
import { contentHeaders } from "./content.ts";
import { bodyOf, collectText, exactly } from "./limits.ts";
import { EXIT, fileInfoScript, listScript, parseListing, readScript, saveScript } from "./remote-scripts.ts";
import { fileEntry, fileListing, type FileStore, type Upload } from "./store.ts";

/** How long the other Mac may stay silent during a download, and take to finish an upload. */
const IDLE_MS = 120_000;
const FINISH_MS = 60_000;

/** The files of the other Mac, over SSH. */
export function remoteFiles(device: FleetDevice): FileStore {
  const rootFolder = config.remoteFilesRoot;
  return {
    async list(requested) {
      const result = await runOn(device, listScript(rootFolder, requested), 20_000);
      check(device, result.code, result.stderr);
      const { root, path, entries } = parseListing(result.stdout);
      return fileListing(device, root, path, entries);
    },

    async send(req, res, requested, download) {
      const info = await runOn(device, fileInfoScript(rootFolder, requested));
      check(device, info.code, info.stderr);
      const [path = "", rawSize = ""] = info.stdout.split("\0");
      const size = /^\d+\n?$/.test(rawSize) ? Number(rawSize) : NaN;
      if (!Number.isSafeInteger(size)) {
        throw new HttpError(`${device.name} gave an unexpected answer`, "remote_failed", 502);
      }
      const headers = { ...contentHeaders(basename(path), download), "Content-Length": size };
      if (req.method === "HEAD" || size === 0) {
        res.writeHead(200, headers).end();
        return;
      }
      if (res.destroyed) return; // The browser went away in the meantime.
      const child = spawn("ssh", sshShellArgs(device, readScript(rootFolder, requested, size)), {
        stdio: ["ignore", "pipe", "ignore"],
      });
      child.on("error", () => res.destroy());
      if (!hasPipes(child)) throw new HttpError("The Mac is too busy. Try again.", "busy", 503);
      res.on("close", () => child.kill());
      // A browser that pauses the download is not a reason to end it.
      res.setTimeout(IDLE_MS, () => void (res.writableNeedDrain || child.kill()));
      try {
        res.writeHead(200, headers);
        await pipeline(child.stdout, exactly(size), res);
      } finally {
        child.kill();
      }
    },

    receive: (req, upload) => saveUpload(device, req, upload),
  };
}

function check(device: FleetDevice, code: number | null, stderr: string): void {
  switch (code) {
    case 0:
      return;
    case 255:
      throw sshError(device, stderr);
    case EXIT.outside:
      throw new HttpError("Path is outside the allowed folder", "path_forbidden", 403);
    case EXIT.missing:
      throw new HttpError("Not found", "not_found", 404);
    case EXIT.notDirectory:
      throw new HttpError("Not a folder", "not_a_directory", 400);
    case EXIT.notFile:
      throw new HttpError("Not a regular file", "not_a_file", 400);
    case EXIT.exists:
      throw new HttpError("A file with this name already exists", "file_exists", 409);
    case EXIT.incomplete:
      throw new HttpError("Upload was incomplete", "upload_incomplete", 400);
  }
  if (/not permitted|denied/i.test(stderr)) {
    throw new HttpError(`Permission denied on ${device.name}`, "permission_denied", 403);
  }
  throw new HttpError(`File access failed on ${device.name}`, "remote_failed", 502);
}

async function saveUpload(device: FleetDevice, req: IncomingMessage, upload: Upload): Promise<FileEntry> {
  const size = Number(req.headers["content-length"]);
  if (!Number.isInteger(size)) {
    throw new HttpError("Content-Length is required", "length_required", 411);
  }
  const script = saveScript(config.remoteFilesRoot, { ...upload, size, id: randomUUID() });
  const child = spawn("ssh", sshShellArgs(device, script));
  const exited = new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  if (!hasPipes(child)) await exited; // Throws.
  const stop = () => child.kill();
  const stdout = collectText(child.stdout, stop);
  const stderr = collectText(child.stderr, stop);
  req.once("close", () => {
    if (!req.complete) stop(); // The browser went away.
  });
  // Once everything is sent, only putting the file in place remains.
  let deadline: NodeJS.Timeout | undefined;
  const sent = pipeline(bodyOf(req), child.stdin)
    .catch(() => {})
    .then(() => {
      if (child.exitCode === null) deadline = setTimeout(stop, FINISH_MS);
    });
  // The exit code says more than the broken pipe that an early exit causes.
  const [code] = await Promise.all([exited, sent]);
  clearTimeout(deadline);
  check(device, code, stderr());
  const [folder = "", modified] = stdout().split("\0");
  return fileEntry(join(folder, upload.name), false, size, Number(modified) * 1000);
}
