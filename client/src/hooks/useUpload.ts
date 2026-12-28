import { useEffect, useRef, useState } from "react";
import type { ApiError, DeviceId } from "../../../shared/types";
import { ask, toast } from "../lib/feedback";
import { size } from "../lib/format";

function uploadError(body: string): string {
  try {
    return (JSON.parse(body) as ApiError).error;
  } catch {
    return "Upload failed";
  }
}

/** Uploads files one after another and asks before it replaces one. */
export function useUpload(device: DeviceId, finished: () => void) {
  const [progress, setProgress] = useState<string>();
  const request = useRef<XMLHttpRequest | null>(null);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      request.current?.abort();
    };
  }, []);

  /** XMLHttpRequest, because fetch does not report upload progress. */
  function send(file: File, folder: string, overwrite: boolean): Promise<XMLHttpRequest | null> {
    const xhr = (request.current = new XMLHttpRequest());
    const query = new URLSearchParams({ device, path: folder, name: file.name });
    if (overwrite) query.set("overwrite", "1");
    xhr.open("POST", "/api/files/upload?" + query);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    setProgress(file.name + " · Starting");
    xhr.upload.onprogress = (e) => setProgress(file.name + " · " + size(e.loaded) + " / " + size(file.size));
    return new Promise((resolve) => {
      xhr.onloadend = () => resolve(xhr);
      xhr.onabort = () => resolve(null);
      xhr.send(file);
    });
  }

  async function upload(files: File[], folder: string) {
    if (progress) return;
    const failures: string[] = [];
    for (const file of files) {
      let xhr = await send(file, folder, false);
      if (xhr?.status === 409) {
        const confirmed = await ask("Overwrite " + file.name + " in " + folder + "?", "Overwrite");
        if (gone.current) return;
        if (confirmed) xhr = await send(file, folder, true);
      }
      if (!xhr) return; // Aborted: the page is gone.
      if (xhr.status < 200 || xhr.status >= 300)
        failures.push(file.name + " · " + (xhr.status === 409 ? "Skipped" : uploadError(xhr.responseText)));
    }
    setProgress(undefined);
    finished();
    if (failures.length) toast(failures.join("\n"));
  }
  return { progress, upload };
}
