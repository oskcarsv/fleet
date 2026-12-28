import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { config } from "../lib/config.ts";
import { HttpError, fileError } from "../lib/errors.ts";
import { resolveJailedPath } from "./path-jail.ts";

/** A folder on the host in which the terminal may start, checked by the path jail. */
export async function hostFolder(requested: string): Promise<string> {
  if (!isAbsolute(requested)) throw new HttpError("Path must be absolute", "path_forbidden", 403);
  try {
    const path = await resolveJailedPath(config.filesRoot, requested);
    if (!(await stat(path)).isDirectory()) {
      throw new HttpError("Not a folder", "not_a_directory", 400);
    }
    return path;
  } catch (error) {
    throw fileError(error);
  }
}

/** The folder if the terminal may start there, otherwise null. */
export async function openableFolder(path: string | null): Promise<string | null> {
  return path ? hostFolder(path).catch(() => null) : null;
}
