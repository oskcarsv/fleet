import { extname } from "node:path";

const TEXT = "text/plain; charset=utf-8";
const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".heic": "image/heic",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".zip": "application/zip",
};
for (const extension of (
  "txt md markdown log csv tsv json jsonl yaml yml toml ini conf cfg env xml html htm css scss less " +
  "js mjs cjs jsx ts mts cts tsx py rb go rs swift kt java c h cc cpp hpp m mm cs php pl lua sh bash " +
  "zsh fish sql graphql proto vue svelte astro plist lock diff patch tex r dart ex exs erl hs scala"
).split(" "))
  MIME[`.${extension}`] = TEXT;
const TEXT_NAMES =
  /^(\.[\w-]+(rc|ignore|config|profile|env|attributes)|\.env.*|makefile|dockerfile|gemfile|rakefile|procfile|license|readme|brewfile)$/i;

export function mimeType(name: string): string {
  return MIME[extname(name).toLowerCase()] ?? (TEXT_NAMES.test(name) ? TEXT : "application/octet-stream");
}
