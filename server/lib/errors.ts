/** An expected failure. Its message and code are safe to show in the browser. */
export class HttpError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status = 403) {
    super(message);
    this.name = "HttpError";
    this.code = code;
    this.status = status;
  }
}

/** Anything unexpected stays in the server's log. */
export function publicMessage(error: unknown): string {
  return error instanceof HttpError ? error.message : "Something went wrong on the server";
}

export function publicCode(error: unknown): string {
  return error instanceof HttpError ? error.code : "internal_error";
}

/** Turns the errors of file system calls into ones for the browser. */
export function fileError(error: unknown): unknown {
  switch ((error as NodeJS.ErrnoException).code) {
    case "ENOENT":
      return new HttpError("Not found", "not_found", 404);
    case "ENOTDIR":
      return new HttpError("Not a folder", "not_a_directory", 400);
    case "ELOOP": // A resolved path holds no links, so one was put there just now.
      return new HttpError("Path is outside allowed root", "path_forbidden", 403);
    case "EACCES":
      return new HttpError("Permission denied", "permission_denied", 403);
    case "EPERM":
      return new HttpError(
        "macOS blocked access to this location. Allow it under Privacy & Security.",
        "permission_denied",
        403,
      );
    case "EEXIST":
    case "EISDIR":
    case "ENOTEMPTY":
      return new HttpError("A file with this name already exists", "file_exists", 409);
    case "ENOSPC":
      return new HttpError("The disk is full", "disk_full", 507);
    default:
      return error;
  }
}
