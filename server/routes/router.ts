import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "../lib/errors.ts";
import type { Client } from "../trust/trust.ts";

export interface ApiRequest {
  req: IncomingMessage;
  res: ServerResponse;
  query: URLSearchParams;
  /** The ":id" part of the route, empty for routes without one. */
  id: string;
  /** The device that sent the request. */
  client: Client;
}

/**
 * Handlers by "METHOD /path". What a handler returns is sent as JSON; one that
 * has written the response itself returns nothing.
 */
export type Routes = Record<string, (request: ApiRequest) => Promise<unknown>>;

type Handler = Routes[string];

/** Finds the handler of a request, with the value of ":id". */
export function createRouter(...groups: Routes[]): (route: string) => { handler: Handler; id: string } {
  const exact = new Map<string, Handler>();
  const patterns: { pattern: RegExp; handler: Handler }[] = [];
  for (const [route, handler] of groups.flatMap((group) => Object.entries(group))) {
    if (route.includes(":id"))
      patterns.push({ pattern: new RegExp(`^${route.replace(":id", "([^/]+)")}$`), handler });
    else exact.set(route, handler);
  }
  return (route) => {
    const handler = exact.get(route);
    if (handler) return { handler, id: "" };
    for (const { pattern, handler } of patterns) {
      const match = pattern.exec(route);
      if (match) return { handler, id: match[1]! };
    }
    throw new HttpError("Not found", "not_found", 404);
  };
}
