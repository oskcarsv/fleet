import { useEffect, useState } from "react";
import { message } from "../lib/api";
import { TEXT_PREVIEW_LIMIT } from "../lib/files";

const TOO_LARGE = "Text previews are limited to 1 MB.";

async function readText(url: string, signal: AbortSignal): Promise<string> {
  const res = await fetch(url, { signal });
  if (!res.ok || !res.body) throw Error("Preview unavailable");
  const reader = res.body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let read = 0,
    text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      read += chunk.value.length;
      if (read > TEXT_PREVIEW_LIMIT) throw Error(TOO_LARGE);
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text.includes("\0") ? "Binary preview unavailable" : text + decoder.decode();
  } finally {
    reader.cancel();
  }
}

/** The text or the reason why there is none. undefined while loading, or without a url. */
export function useTextPreview(url: string | null, sizeBytes: number): string | undefined {
  const [text, setText] = useState<string>();
  useEffect(() => {
    if (!url) return;
    if (sizeBytes > TEXT_PREVIEW_LIMIT) {
      setText(TOO_LARGE);
      return;
    }
    const abort = new AbortController();
    readText(url, abort.signal)
      .then(setText)
      .catch((e) => {
        // A fatal TextDecoder reports bytes that are not UTF-8 as a TypeError.
        if (!abort.signal.aborted) setText(e instanceof TypeError ? "Preview unavailable" : message(e));
      });
    return () => abort.abort();
  }, [url, sizeBytes]);
  return text;
}
