import fs from "node:fs/promises";
import path from "node:path";
import { HttpError } from "../lib/errors.ts";

export function isInsideRoot(root: string, candidate: string): boolean {
  if (
    !root ||
    !candidate ||
    root.includes("\0") ||
    candidate.includes("\0") ||
    !path.isAbsolute(root) ||
    !path.isAbsolute(candidate)
  ) {
    return false;
  }
  const normalizedRoot = path.resolve(root);
  const normalizedCandidate = path.resolve(candidate);
  const rel = path.relative(normalizedRoot, normalizedCandidate);
  if (rel === "") {
    return true;
  }
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

const MAX_SYMLINK_HOPS = 40;

function relativeToAllowedRoots(realRoot: string, lexicalRoot: string, target: string): string | null {
  if (isInsideRoot(realRoot, target)) {
    return path.relative(realRoot, target);
  }
  if (isInsideRoot(lexicalRoot, target)) {
    return path.relative(lexicalRoot, target);
  }
  return null;
}

export async function resolveJailedPath(root: string, requested: string | undefined): Promise<string> {
  if (!root || root.includes("\0")) {
    throw new HttpError("Invalid root path", "path_forbidden", 403);
  }

  let realRoot: string;
  try {
    realRoot = await fs.realpath(root);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT") {
      throw new HttpError("Not found", "not_found", 404);
    }
    throw err;
  }

  if (requested === undefined || requested === "") {
    return realRoot;
  }

  if (requested.includes("\0")) {
    throw new HttpError("Path contains NUL byte", "path_forbidden", 403);
  }

  const lexicalRoot = path.resolve(root);
  const candidate = path.isAbsolute(requested) ? path.resolve(requested) : path.resolve(realRoot, requested);

  const initialRel = relativeToAllowedRoots(realRoot, lexicalRoot, candidate);
  if (initialRel === null) {
    throw new HttpError("Path is outside allowed root", "path_forbidden", 403);
  }

  const normalizedCandidate = initialRel === "" ? realRoot : path.join(realRoot, initialRel);

  try {
    const realCandidate = await fs.realpath(normalizedCandidate);
    if (!isInsideRoot(realRoot, realCandidate)) {
      throw new HttpError("Path is outside allowed root", "path_forbidden", 403);
    }
    return realCandidate;
  } catch (err) {
    if (err instanceof HttpError) {
      throw err;
    }
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ELOOP") {
      throw new HttpError("Path symlink loop detected", "path_forbidden", 403);
    }
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      throw err;
    }
  }

  // Missing leaf or intermediate path: verify every existing prefix & symlink
  // stays inside realRoot before reporting 404, so we never leak existence
  // outside the jail.
  const segments = initialRel === "" ? [] : initialRel.split(path.sep);
  let current = realRoot;
  let hops = 0;

  while (segments.length > 0) {
    const seg = segments.shift()!;
    const next = path.join(current, seg);

    let stat;
    try {
      stat = await fs.lstat(next);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === "ENOENT" || code === "ENOTDIR") {
        throw new HttpError("Not found", "not_found", 404);
      }
      throw err;
    }

    if (stat.isSymbolicLink()) {
      hops += 1;
      if (hops > MAX_SYMLINK_HOPS) {
        throw new HttpError("Too many symbolic links", "path_forbidden", 403);
      }
      const linkTarget = await fs.readlink(next);
      const resolvedTarget = path.resolve(current, linkTarget);
      const targetRel = relativeToAllowedRoots(realRoot, lexicalRoot, resolvedTarget);
      if (targetRel === null) {
        throw new HttpError("Path is outside allowed root", "path_forbidden", 403);
      }
      const targetSegments = targetRel === "" ? [] : targetRel.split(path.sep);
      segments.unshift(...targetSegments);
      current = realRoot;
    } else {
      current = next;
    }
  }

  throw new HttpError("Not found", "not_found", 404);
}

// Reject ASCII C0 controls (0x00-0x1F), DEL (0x7F), and C1 controls (0x80-0x9F).
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;

export function sanitizeFilename(name: string): string {
  if (typeof name !== "string" || name.length === 0) {
    throw new HttpError("Filename cannot be empty", "invalid_filename", 400);
  }
  if (name === "." || name === "..") {
    throw new HttpError("Invalid filename", "invalid_filename", 400);
  }
  if (name.includes("/") || name.includes("\\")) {
    throw new HttpError("Filename must not contain path separators", "invalid_filename", 400);
  }
  if (CONTROL_CHAR_RE.test(name)) {
    throw new HttpError("Filename contains control characters", "invalid_filename", 400);
  }
  if (Buffer.byteLength(name, "utf8") > 255) {
    throw new HttpError("Filename exceeds 255 UTF-8 bytes", "invalid_filename", 400);
  }
  return name;
}
