import { mimeType } from "./mime.ts";

export function contentHeaders(name: string, download: boolean): Record<string, string> {
  const type = mimeType(name);
  const headers: Record<string, string> = {
    "Content-Type": type,
    "Content-Disposition":
      `${download ? "attachment" : "inline"}; filename*=UTF-8''` +
      encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`),
    "Cache-Control": "private, no-store",
  };
  // A stored SVG must never run script on Fleet's origin, which can open
  // terminals. Browsers' PDF viewers do not work inside a sandbox.
  if (type !== "application/pdf") {
    headers["Content-Security-Policy"] =
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox";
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
