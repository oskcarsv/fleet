import { posix } from "node:path";
import type { FileEntry } from "../../../shared/types.ts";
import { HttpError } from "../../lib/errors.ts";
import { shellQuote } from "../../lib/exec.ts";
import { fileEntry } from "./store.ts";

/*
 * POSIX sh scripts that work on the files of the other Mac. They run over SSH,
 * so every value in them is quoted, and they answer with these exit codes.
 */
export const EXIT = {
  outside: 43,
  missing: 44,
  notDirectory: 45,
  notFile: 46,
  exists: 47,
  incomplete: 48,
} as const;

/** The "/" marks the end: stat adds no line break after a name that ends with one. */
const RECORD = "@@%HT|%z|%m|%N/";

/** Removes "." and ".." before the path reaches the shell. */
function normalize(requested: string): string {
  const path = posix.normalize(requested).replace(/(?<=.)\/$/, "");
  if (requested.includes("\0") || path === ".." || path.startsWith("../")) {
    throw new HttpError("Path is outside the allowed folder", "path_forbidden", 403);
  }
  return path;
}

/**
 * Sets $root and $p to resolved paths, or exits. A missing path only counts as
 * missing when its nearest existing folder is inside the root; otherwise the
 * answer would tell which files exist outside. The "x" protects newlines at the
 * end of a name, which $(…) would remove.
 */
function jail(root: string | null, requested: string | undefined): string {
  return `root=$(realpath ${root ? shellQuote(root) : '"$HOME"'} && printf x) || exit ${EXIT.missing}
root=\${root%??}
req=${shellQuote(requested ? normalize(requested) : ".")}
case "$req" in /*) ;; *) req=\${root%/}/$req;; esac
missing=
until p=$(realpath "$req" 2>/dev/null && printf x); do
  [ -L "$req" ] && exit ${EXIT.outside}
  missing=1
  req=\${req%/*}
  [ -n "$req" ] || req=/
done
p=\${p%??}
case "\${p%/}/" in "\${root%/}/"*) ;; *) exit ${EXIT.outside};; esac
[ -z "$missing" ] || exit ${EXIT.missing}
`;
}

/** Prints the root and the folder, each followed by NUL, then one record per entry. */
export function listScript(root: string | null, requested: string | undefined): string {
  // Links that leave the root are listed, but reveal nothing about the target.
  const describeLinks = `root=$1; shift
for link do
  target=$(realpath "$link" 2>/dev/null && printf x)
  case "\${target%??}/" in
    "\${root%/}/"*) stat -L -f "${RECORD}" "$link";;
    *) stat -f "${RECORD}" "$link";;
  esac
done`;
  const find = "find . -mindepth 1 -maxdepth 1";
  return `${jail(root, requested)}[ -d "$p" ] || exit ${EXIT.notDirectory}
cd "$p" && ls -f >/dev/null || exit 1
printf '%s\\000%s\\000' "$root" "$p"
${find} ! -type l -exec stat -f '${RECORD}' {} +
${find} -type l -exec /bin/sh -c ${shellQuote(describeLinks)} sh "$root" {} +
exit 0`;
}

export function parseListing(output: string): { root: string; path: string; entries: FileEntry[] } {
  const [root = "", path = "", records = ""] = output.split("\0");
  const entries: FileEntry[] = [];
  // Names may hold newlines but never "/", so none can look like a new record.
  for (const record of records.split(/^(?=@@[^\n|]*\|\d+\|-?\d+\|\.\/)/m)) {
    const match = /^@@([^|]*)\|(\d+)\|(-?\d+)\|\.\/([^/]*)\/\n$/.exec(record);
    if (!match) continue;
    const [, type, size, modified, name] = match;
    entries.push(
      fileEntry(
        `${path.replace(/\/$/, "")}/${name}`,
        type === "Directory",
        Number(size),
        Number(modified) * 1000,
      ),
    );
  }
  return { root, path, entries };
}

/** Prints the resolved path, followed by NUL, and the size. */
export function fileInfoScript(root: string | null, requested: string): string {
  return `${jail(root, requested)}[ -f "$p" ] || exit ${EXIT.notFile}
printf '%s\\000' "$p"
stat -f %z "$p"`;
}

/** Prints the file, up to the size that was announced to the browser. */
export function readScript(root: string | null, requested: string, size: number): string {
  return `${jail(root, requested)}[ -f "$p" ] || exit ${EXIT.notFile}
exec head -c ${size} "$p"`;
}

/**
 * Saves its input. A dropped connection looks like a normal end of input, so
 * the size is compared before the file is put in place. A replaced file passes
 * its permissions on. Prints the resolved
 * folder, followed by NUL, and the modification time.
 */
export function saveScript(
  root: string | null,
  upload: { directory: string; name: string; overwrite: boolean; size: number; id: string },
): string {
  const { directory, name, overwrite, size, id } = upload;
  return `${jail(root, directory)}[ -d "$p" ] || exit ${EXIT.notDirectory}
target="\${p%/}/"${shellQuote(name)}
[ -d "$target" ] && exit ${EXIT.exists}
${overwrite ? "" : `{ [ -e "$target" ] || [ -L "$target" ]; } && exit ${EXIT.exists}`}
mode=
${overwrite ? `[ -f "$target" ] && [ ! -L "$target" ] && mode=$(stat -f %Lp "$target") && umask 077` : ""}
tmp="\${p%/}/"${shellQuote(`.fleet-upload-${id}`)}
trap 'rm -f "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
set -C
cat > "$tmp" || exit 1
[ "$(stat -f %z "$tmp")" -eq ${size} ] || exit ${EXIT.incomplete}
[ -z "$mode" ] || chmod "$mode" "$tmp" || exit 1
modified=$(stat -f %m "$tmp")
${overwrite ? 'mv -f "$tmp" "$target" || exit 1' : `ln "$tmp" "$target" 2>/dev/null || exit ${EXIT.exists}`}
printf '%s\\000%s' "$p" "$modified"`;
}
