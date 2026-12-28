import type { IncomingMessage } from "node:http";
import { HttpError } from "../lib/errors.ts";

export function parseUrl(req: IncomingMessage): URL {
  const url = URL.parse(`http://fleet${req.url}`);
  if (!url) throw new HttpError("Invalid URL", "invalid_url", 400);
  return url;
}

export function decodePath(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    throw new HttpError("Invalid URL", "invalid_url", 400);
  }
}

export function required(query: URLSearchParams, name: string): string {
  const value = query.get(name);
  if (!value) throw new HttpError(`Missing "${name}"`, "missing_parameter", 400);
  return value;
}

export async function readJson(req: IncomingMessage, limit = 64 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new HttpError("Request is too large", "too_large", 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError("Invalid JSON", "invalid_json", 400);
  }
}

/** Ends requests whose body stops arriving. A slow upload that moves on may take as long as it needs. */
export function limitIdleBody(req: IncomingMessage, idleMs: number): void {
  req.setTimeout(idleMs, () => {
    req.destroy(new HttpError("The connection stalled", "request_timeout", 408));
  });
  req.once("end", () => req.setTimeout(0));
}
