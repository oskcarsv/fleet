import type { FleetDevice } from "../../../shared/types.ts";
import { config } from "../../lib/config.ts";
import { HttpError } from "../../lib/errors.ts";
import { sanitizeFilename } from "../../security/path-jail.ts";
import { localFiles } from "./local.ts";
import { remoteFiles } from "./remote.ts";
import type { FileStore } from "./store.ts";

/** The file store of a Mac, with the checks that do not depend on where it is. */
export function filesOf(device: FleetDevice): FileStore {
  const store = device.isHost ? localFiles(device) : remoteFiles(device);
  return {
    list: store.list,
    send: store.send,
    async receive(req, upload) {
      const name = sanitizeFilename(upload.name);
      if (Number(req.headers["content-length"] ?? 0) > config.maxUploadBytes) {
        throw new HttpError("File is too large", "file_too_large", 413);
      }
      return store.receive(req, { ...upload, name });
    },
  };
}
