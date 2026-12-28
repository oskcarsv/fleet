import { useRef, useState } from "react";
import { Home, Upload } from "lucide-react";
import type { DeviceId, FileEntry, FileListing } from "../../../../shared/types";
import { Loading } from "../../components/Loading";
import { Menu } from "../../components/Menu";
import { useDirectory } from "../../hooks/useDirectory";
import { useUpload } from "../../hooks/useUpload";
import { arrange, sortNames, type SortKey } from "../../lib/files";
import { FilePreview } from "./FilePreview";
import { FileRow } from "./FileRow";

export function FileBrowser({ device }: { device: DeviceId }) {
  const { listing, error, open, reload } = useDirectory(device);
  const { progress, upload } = useUpload(device, reload);
  const [filter, setFilter] = useState(""),
    [hidden, setHidden] = useState(false),
    [sort, setSort] = useState<SortKey>("name"),
    [preview, setPreview] = useState<FileEntry>(),
    [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const entries = listing && arrange(listing.entries, { filter, hidden, sort });
  function go(path: string) {
    open(path);
    setFilter("");
  }
  function send(files: FileList | null) {
    if (listing) upload(Array.from(files || []), listing.path);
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
        send(e.dataTransfer.files);
      }}
    >
      <Breadcrumbs listing={listing} go={go} />
      <div className="row">
        <input
          className="grow"
          aria-label="Filter files"
          placeholder="Filter files"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <Menu label="Sort files" items={sortNames} choose={(v) => setSort(v as SortKey)} value={sort} />
      </div>
      <header>
        <label>
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Show hidden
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
            send(e.target.files);
            e.target.value = "";
          }}
        />
      </header>
      <small role="status">{progress}</small>
      {error ? (
        <p>
          {error} <button onClick={reload}>Retry</button>
        </p>
      ) : !entries ? (
        <Loading />
      ) : entries.length === 0 ? (
        <p>No files to show.</p>
      ) : (
        entries.map((file) => (
          <FileRow
            key={file.path}
            device={device}
            file={file}
            open={() => (file.isDirectory ? go(file.path) : setPreview(file))}
          />
        ))
      )}
      {preview && <FilePreview device={device} file={preview} close={() => setPreview(undefined)} />}
    </section>
  );
}

function Breadcrumbs({ listing, go }: { listing?: FileListing; go: (path: string) => void }) {
  const root = listing?.root.replace(/\/$/, "") ?? "";
  const parts = listing?.path.slice(listing.root.length).split("/").filter(Boolean) ?? [];
  return (
    <div className="row">
      <button onClick={() => go("")}>
        <Home />
        Root
      </button>
      {parts.map((part, i) => (
        <button key={i} onClick={() => go(root + "/" + parts.slice(0, i + 1).join("/"))}>
          / {part}
        </button>
      ))}
    </div>
  );
}
