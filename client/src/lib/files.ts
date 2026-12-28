import type { DeviceId, FileEntry } from "../../../shared/types";

export const TEXT_PREVIEW_LIMIT = 1_000_000;

export function contentUrl(device: DeviceId, file: FileEntry, download = false): string {
  return (
    "/api/files/content?" + new URLSearchParams({ device, path: file.path }) + (download ? "&download=1" : "")
  );
}

export type FileKind = "image" | "pdf" | "text";

/** What the preview should try. Anything unknown is read as text. */
export function previewKind(file: FileEntry): FileKind {
  if (
    /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(file.mimeType || "") ||
    /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(file.name)
  )
    return "image";
  return file.mimeType === "application/pdf" || /\.pdf$/i.test(file.name) ? "pdf" : "text";
}

export const sortNames = { name: "Name", date: "Newest", size: "Largest" };
export type SortKey = keyof typeof sortNames;

const compare: Record<SortKey, (a: FileEntry, b: FileEntry) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  date: (a, b) => b.modifiedAt.localeCompare(a.modifiedAt),
  size: (a, b) => b.sizeBytes - a.sizeBytes,
};

/** Folders first, then the chosen order. */
export function arrange(
  entries: FileEntry[],
  { filter, hidden, sort }: { filter: string; hidden: boolean; sort: SortKey },
): FileEntry[] {
  return entries
    .filter((f) => (hidden || !f.name.startsWith(".")) && f.name.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || compare[sort](a, b));
}
