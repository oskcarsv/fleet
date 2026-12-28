import type { DeviceId, FileEntry } from "../../../../shared/types";
import { Modal } from "../../components/Modal";
import { useTextPreview } from "../../hooks/useTextPreview";
import { contentUrl, previewKind } from "../../lib/files";

export function FilePreview({
  device,
  file,
  close,
}: {
  device: DeviceId;
  file: FileEntry;
  close: () => void;
}) {
  const url = contentUrl(device, file);
  const kind = previewKind(file);
  const text = useTextPreview(kind === "text" ? url : null, file.sizeBytes);
  return (
    <Modal title={file.name} close={close}>
      {kind === "image" && <img src={url} alt={file.name} />}
      {kind === "pdf" && <iframe title={file.name} src={url} />}
      {kind === "text" && <pre>{text ?? "Loading…"}</pre>}
      <a className="button" download href={contentUrl(device, file, true)}>
        Download
      </a>
    </Modal>
  );
}
