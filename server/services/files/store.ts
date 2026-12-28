import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname } from "node:path";
import type { FileEntry, FileListing, FleetDevice } from "../../../shared/types.ts";
import { mimeType } from "./mime.ts";

export interface Upload {
  directory: string;
  /** Already checked: a single name without separators. */
  name: string;
  overwrite: boolean;
}

/** The files of one Mac. Every path is checked against the root of the store. */
export interface FileStore {
  list(requested: string | undefined): Promise<FileListing>;
  send(req: IncomingMessage, res: ServerResponse, requested: string, download: boolean): Promise<void>;
  receive(req: IncomingMessage, upload: Upload): Promise<FileEntry>;
}

export function fileEntry(path: string, isDirectory: boolean, size: number, modified: number): FileEntry {
  const name = basename(path);
  const date = new Date(modified);
  return {
    name,
    path,
    isDirectory,
    sizeBytes: isDirectory ? 0 : size,
    // A file may carry a time that JavaScript cannot represent.
    modifiedAt: (Number.isNaN(date.getTime()) ? new Date(0) : date).toISOString(),
    ...(!isDirectory && { mimeType: mimeType(name) }),
  };
}

export function fileListing(
  device: FleetDevice,
  root: string,
  path: string,
  entries: FileEntry[],
): FileListing {
  return { deviceId: device.id, root, path, parent: path === root ? null : dirname(path), entries };
}
