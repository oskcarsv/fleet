import type { IncomingMessage } from "node:http";
import type { Readable } from "node:stream";
import { Transform } from "node:stream";
import { HttpError } from "../../lib/errors.ts";

/** The body of a request. Unlike the request itself, it can fail midway and still leave room for an answer. */
export function bodyOf(req: IncomingMessage): AsyncIterable<Buffer> {
  return req.iterator({ destroyOnReturn: false });
}

/** Lets at most this many bytes through. */
export function atMost(limit: number): Transform {
  let received = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      if (received > limit) callback(new HttpError("File is too large", "file_too_large", 413));
      else callback(null, chunk);
    },
  });
}

/** Fails unless exactly this many bytes arrive, as announced in Content-Length. */
export function exactly(size: number): Transform {
  let received = 0;
  const wrongSize = () => new HttpError("The file changed during the transfer", "remote_failed", 502);
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      if (received > size) callback(wrongSize());
      else callback(null, chunk);
    },
    flush(callback) {
      callback(received === size ? null : wrongSize());
    },
  });
}

/** Collects text output and calls back when there is more than any correct program prints. */
export function collectText(stream: Readable, onOverflow: () => void, limit = 64 * 1024): () => string {
  let text = "";
  stream.setEncoding("utf8").on("data", (chunk: string) => {
    if (text.length + chunk.length > limit) onOverflow();
    else text += chunk;
  });
  return () => text;
}
