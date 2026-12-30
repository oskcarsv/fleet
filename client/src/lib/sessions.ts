/** The same rule as on the server. */
export const validSession = (name: string) => /^[A-Za-z0-9_-]{1,64}$/.test(name);

/** What was typed, with hyphens for spaces. */
export const sessionName = (typed: string) => typed.trim().replace(/\s+/g, "-");

/**
 * A free name such as "session-2". Opening a name that exists would attach to
 * it, so without a list the name is random.
 */
export function newSessionName(taken: string[] | undefined): string {
  // randomUUID() needs HTTPS.
  if (!taken) return "session-" + crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36);
  let n = 1;
  while (taken.includes("session-" + n)) n++;
  return "session-" + n;
}
