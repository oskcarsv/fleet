import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiError } from "../../shared/types.ts";
import { HttpError, publicCode, publicMessage } from "../lib/errors.ts";

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; worker-src 'self'; " +
    "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
};

export function setSecurityHeaders(res: ServerResponse): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
}

/** Uses the status set on the response, 200 by default. */
export function sendJson(res: ServerResponse, body: unknown): void {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export function sendError(req: IncomingMessage, res: ServerResponse, error: unknown): void {
  const code = (error as NodeJS.ErrnoException).code;
  const disconnected = code === "ERR_STREAM_PREMATURE_CLOSE" || code === "ECONNRESET";
  const known = error instanceof HttpError;
  if (!known && !disconnected) console.error(`${req.method} ${req.url?.split("?")[0]} failed:`, error);
  if (res.headersSent || res.destroyed) {
    res.destroy();
    return;
  }
  // The rest of a rejected upload is not worth receiving.
  if (!req.complete) res.setHeader("Connection", "close");
  res.statusCode = known ? error.status : 500;
  sendJson(res, { error: publicMessage(error), code: publicCode(error) } satisfies ApiError);
}
