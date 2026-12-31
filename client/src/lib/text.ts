/** Size of a text as UTF-8, which is what the limits of the server count. */
export const byteSize = (text: string) => new TextEncoder().encode(text).length;

/** Cuts a long text into parts, never inside a character. */
export function* parts(text: string, size: number): Generator<string> {
  for (let from = 0; from < text.length;) {
    let to = Math.min(from + size, text.length);
    const last = text.charCodeAt(to - 1);
    if (to < text.length && last >= 0xd800 && last <= 0xdbff) to++;
    yield text.slice(from, to);
    from = to;
  }
}
