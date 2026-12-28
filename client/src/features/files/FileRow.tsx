import { Download, File, FileCode, FileImage, FileText, Folder } from "lucide-react";
import type { DeviceId, FileEntry } from "../../../../shared/types";
import { contentUrl } from "../../lib/files";
import { size } from "../../lib/format";

function iconFor(file: FileEntry) {
  if (file.isDirectory) return Folder;
  if (file.mimeType?.startsWith("image/")) return FileImage;
  if (/\.(tsx?|jsx?|py|json)$/i.test(file.name)) return FileCode;
  return file.mimeType?.startsWith("text/") ? FileText : File;
}

export function FileRow({ device, file, open }: { device: DeviceId; file: FileEntry; open: () => void }) {
  const Icon = iconFor(file);
  return (
    <header className="item">
      <button className="grow filename" onClick={open}>
        <Icon />
        {file.name}
      </button>
      <small>
        {new Date(file.modifiedAt).toLocaleDateString()}
        {!file.isDirectory && <span>{size(file.sizeBytes)}</span>}
      </small>
      {!file.isDirectory && (
        <a
          className="button"
          aria-label={"Download " + file.name}
          download
          href={contentUrl(device, file, true)}
        >
          <Download />
        </a>
      )}
    </header>
  );
}
