import { open } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname } from "node:path";
import { pipeline } from "node:stream/promises";
import { HttpError } from "../lib/errors.ts";
import { resolveJailedPath } from "../security/path-jail.ts";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** Serves the built client. Paths without an extension get the app shell. */
export async function sendStatic(
  req: IncomingMessage,
  res: ServerResponse,
  root: string,
  pathname: string,
): Promise<void> {
  const relative = pathname.slice(1);
  const requested = extname(relative) ? relative : "index.html";
  let path: string;
  try {
    path = await resolveJailedPath(root, requested);
  } catch (error) {
    if (requested === "index.html") {
      throw new HttpError("The client is not built. Run: npm run build", "client_missing", 503);
    }
    throw error;
  }
  const file = await open(path);
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new HttpError("Not found", "not_found", 404);
    res.writeHead(200, {
      "Content-Type": MIME[extname(path)] ?? "application/octet-stream",
      "Content-Length": info.size,
      // Vite puts a content hash in every file name below /assets/.
      "Cache-Control": relative.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    });
    if (req.method === "HEAD" || info.size === 0) res.end();
    else await pipeline(file.createReadStream({ autoClose: false }), res);
  } finally {
    await file.close();
  }
}
