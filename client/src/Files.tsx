import { Menu, ask, toast, Segment } from "./ui";
import { FileCode, FileImage, FileText } from "lucide-react";
import { useEffect, useState, useRef } from "react";
import { Folder, File, Download, Upload, Home } from "lucide-react";
import type { ApiError, FileEntry, FileListing, DeviceId } from "../../shared/types";
import { Loading, Modal, CopyButton, size, api, message, type Fleet } from "./common";
function Clipboard({ clipboard, send, status }: Fleet) {
  const [text, setText] = useState("");
  if (!clipboard) return <Loading />;
  return (
    <section className="panel">
      <h2>Shared Clipboard</h2>
      <fieldset disabled={status !== "Live"}>
        <textarea
          aria-label="Shared text"
          placeholder="Text, link or snippet"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="row">
          <button
            className="secondary"
            disabled={!text}
            onClick={() => {
              if (send({ type: "clipboard:set", text })) setText("");
            }}
          >
            Send
          </button>
          <button disabled={!clipboard.items.length} onClick={() => send({ type: "clipboard:clear" })}>
            Clear history
          </button>
        </div>
        <label>
          <input
            type="checkbox"
            checked={clipboard.macSyncEnabled}
            onChange={(e) => send({ type: "clipboard:sync", enabled: e.target.checked })}
          />{" "}
          Sync with Mac pasteboard
        </label>
        <small>While enabled, anything copied on the host Mac, including passwords, is shared.</small>
      </fieldset>
      {clipboard.items.map((item) => (
        <div className="item" key={item.id}>
          <header>
            <small>
              {item.sourceDevice} · {new Date(item.updatedAt).toLocaleString()}
            </small>
            <CopyButton value={item.text} />
          </header>
          {/^https?:\/\/[^\s]+$/i.test(item.text) ? (
            <a href={item.text} target="_blank" rel="noopener noreferrer">
              {item.text}
            </a>
          ) : (
            <pre>{item.text}</pre>
          )}
        </div>
      ))}
    </section>
  );
}
const content = (device: DeviceId, f: FileEntry) =>
  "/api/files/content?" + new URLSearchParams({ device, path: f.path });
function Preview({ device, f, close }: { device: DeviceId; f: FileEntry; close: () => void }) {
  const url = content(device, f);
  const image =
    /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(f.mimeType || "") ||
    /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(f.name);
  const pdf = f.mimeType === "application/pdf" || /\.pdf$/i.test(f.name);
  const [text, setText] = useState<string>();
  useEffect(() => {
    if (image || pdf) return;
    const abort = new AbortController();
    async function read() {
      const limit = 1_000_000;
      if (f.sizeBytes > limit) throw Error("Text previews are limited to 1 MB.");
      const res = await fetch(url, { signal: abort.signal });
      if (!res.ok || !res.body) throw Error("Preview unavailable");
      const reader = res.body.getReader(),
        decoder = new TextDecoder("utf-8", { fatal: true });
      let n = 0,
        value = "";
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          n += chunk.value.length;
          if (n > limit) throw Error("Text previews are limited to 1 MB.");
          value += decoder.decode(chunk.value, { stream: true });
        }
        setText(value.includes("\0") ? "Binary preview unavailable" : value + decoder.decode());
      } finally {
        reader.cancel();
      }
    }
    read().catch((e) => {
      // A fatal TextDecoder reports bytes that are not UTF-8 as a TypeError.
      if (!abort.signal.aborted) setText(e instanceof TypeError ? "Preview unavailable" : message(e));
    });
    return () => abort.abort();
  }, [url]);
  return (
    <Modal title={f.name} close={close}>
      {image ? (
        <img src={url} alt={f.name} />
      ) : pdf ? (
        <iframe title={f.name} src={url} />
      ) : (
        <pre>{text ?? "Loading…"}</pre>
      )}
      <a className="button" download href={url + "&download=1"}>
        Download
      </a>
    </Modal>
  );
}
function uploadError(body: string) {
  try {
    return (JSON.parse(body) as ApiError).error;
  } catch {
    return "Upload failed";
  }
}
function Browser({ device }: { device: DeviceId }) {
  const [path, setPath] = useState(""),
    [listing, setListing] = useState<FileListing>(),
    [error, setError] = useState(""),
    [version, setVersion] = useState(0);
  const [filter, setFilter] = useState(""),
    [hidden, setHidden] = useState(false),
    [sort, setSort] = useState("name"),
    [preview, setPreview] = useState<FileEntry>();
  const [progress, setProgress] = useState<string>(),
    [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    request = useRef<XMLHttpRequest | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    let active = true;
    setListing(undefined);
    setError("");
    api<FileListing>("files?" + new URLSearchParams(path ? { device, path } : { device }))
      .then((data) => {
        if (active) setListing(data);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [path, version, device]);
  async function upload(files: File[]) {
    if (!listing || progress) return;
    const failures: string[] = [];
    for (const file of files) {
      let overwrite = false;
      while (true) {
        const xhr = (request.current = new XMLHttpRequest());
        const query = new URLSearchParams({ device, path: listing.path, name: file.name });
        if (overwrite) query.set("overwrite", "1");
        xhr.open("POST", "/api/files/upload?" + query);
        xhr.setRequestHeader("Content-Type", "application/octet-stream");
        setProgress(file.name + " · Starting");
        xhr.upload.onprogress = (e) =>
          setProgress(file.name + " · " + size(e.loaded) + " / " + size(file.size));
        const result = await new Promise<string>((resolve) => {
          xhr.onloadend = () => resolve("done");
          xhr.onabort = () => resolve("abort");
          xhr.send(file);
        });
        if (result === "abort") return;
        if (
          xhr.status === 409 &&
          !overwrite &&
          (await ask("Overwrite " + file.name + " in " + listing.path + "?", "Overwrite"))
        ) {
          overwrite = true;
          continue;
        }
        if (xhr.status < 200 || xhr.status >= 300)
          failures.push(
            file.name + " · " + (xhr.status === 409 ? "Skipped" : uploadError(xhr.responseText)),
          );
        break;
      }
    }
    setProgress(undefined);
    setVersion((v) => v + 1);
    if (failures.length) toast(failures.join("\n"));
  }
  const entries = listing?.entries
    .filter(
      (f) => (hidden || !f.name.startsWith(".")) && f.name.toLowerCase().includes(filter.toLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(b.isDirectory) - Number(a.isDirectory) ||
        (sort === "size"
          ? b.sizeBytes - a.sizeBytes
          : sort === "date"
            ? b.modifiedAt.localeCompare(a.modifiedAt)
            : a.name.localeCompare(b.name)),
    );
  const parts = listing?.path.slice(listing.root.length).split("/").filter(Boolean) || [];
  function go(p: string) {
    setPath(p);
    setFilter("");
  }
  return (
    <section
      className={"panel browser " + (drag ? "drag" : "")}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        upload(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="row">
        <button onClick={() => go("")}>
          <Home />
          Root
        </button>
        {parts.map((part, i) => (
          <button
            key={i}
            onClick={() => go(listing!.root.replace(/\/$/, "") + "/" + parts.slice(0, i + 1).join("/"))}
          >
            / {part}
          </button>
        ))}
      </div>
      <div className="row">
        <input
          className="grow"
          aria-label="Filter files"
          placeholder="Filter files"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <Menu
          label="Sort files"
          items={{ name: "Name", date: "Newest", size: "Largest" }}
          choose={setSort}
          value={sort}
        />
      </div>
      <header>
        <label>
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Show
          hidden
        </label>
        <button disabled={!listing || !!progress} onClick={() => input.current?.click()}>
          <Upload />
          Upload
        </button>
        <input
          hidden
          multiple
          ref={input}
          type="file"
          onChange={(e) => {
            upload(Array.from(e.target.files || []));
            e.target.value = "";
          }}
        />
      </header>
      <small role="status">{progress}</small>
      {error ? (
        <p>
          {error} <button onClick={() => setVersion((v) => v + 1)}>Retry</button>
        </p>
      ) : !entries ? (
        <Loading />
      ) : entries.length === 0 ? (
        <p>No files to show.</p>
      ) : (
        entries.map((f) => (
          <header className="item" key={f.path}>
            <button
              className="grow filename"
              onClick={() => (f.isDirectory ? go(f.path) : setPreview(f))}
            >
              {f.isDirectory ? (
                <Folder />
              ) : f.mimeType?.startsWith("image/") ? (
                <FileImage />
              ) : /\.(tsx?|jsx?|py|json)$/i.test(f.name) ? (
                <FileCode />
              ) : f.mimeType?.startsWith("text/") ? (
                <FileText />
              ) : (
                <File />
              )}
              {f.name}
            </button>
            <small>
              {new Date(f.modifiedAt).toLocaleDateString()}
              {!f.isDirectory && <span>{size(f.sizeBytes)}</span>}
            </small>
            {!f.isDirectory && (
              <a
                className="button"
                aria-label={"Download " + f.name}
                download
                href={content(device, f) + "&download=1"}
              >
                <Download />
              </a>
            )}
          </header>
        ))
      )}
      {preview && <Preview device={device} f={preview} close={() => setPreview(undefined)} />}
    </section>
  );
}
export default function Files(props: Fleet & { device: DeviceId }) {
  const [clip, setClip] = useState(false);
  return (
    <>
      <div className="row segments">
        <Segment
          label="Files or clipboard"
          items={["Files", "Clipboard"]}
          value={clip ? "Clipboard" : "Files"}
          choose={(item) => setClip(item === "Clipboard")}
        />
      </div>
      <div className={"files " + (clip ? "clip" : "")}>
        <Browser key={props.device} device={props.device} />
        <div>
          <Clipboard {...props} />
        </div>
      </div>
    </>
  );
}
