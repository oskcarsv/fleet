import type { ApiError } from "../../../shared/types";

/** Address of a WebSocket on the server that served this page. */
export const ws = (path: string) => location.origin.replace(/^http/, "ws") + "/ws/" + path;

/** Calls /api/PATH, with a JSON body as POST. Throws the server's message for any error. */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    "/api/" + path,
    body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {},
  );
  const data = (await response.json()) as T | ApiError;
  if (!response.ok) throw Error((data as ApiError).error || response.statusText);
  return data as T;
}

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Loads the page again when this device is no longer trusted. The server then sends one that explains it. */
export async function leaveIfRefused(): Promise<void> {
  try {
    const response = await fetch("/api/health");
    if (response.status === 403 && ((await response.json()) as ApiError).code === "approval_required")
      location.reload();
  } catch {
    // The server is not there.
  }
}
