/** Fewer solid pixels than this cannot be found on a screen. A thin text cursor has about twenty. */
const ENOUGH = 8;

/** Whether an RGBA picture shows something. */
export function hasVisibleShape(rgba: ArrayLike<number>): boolean {
  let solid = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! >= 128 && ++solid >= ENOUGH) return true;
  return false;
}

async function isVisible(cursor: string): Promise<boolean> {
  const source = /url\(["']?(data:[^"')]+)/.exec(cursor)?.[1];
  if (!source) return cursor !== "" && cursor !== "none";
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    return hasVisibleShape(context.getImageData(0, 0, image.width, image.height).data);
  } catch {
    return false;
  }
}

/**
 * noVNC hides the pointer until the Mac sends a shape, and draws an empty shape
 * as it is. Both leave no pointer at all, so show this computer's own instead.
 */
export function keepCursorVisible(canvas: HTMLCanvasElement): () => void {
  let checked: string | undefined;
  async function check() {
    const cursor = canvas.style.cursor;
    if (cursor === checked) return; // Resizing changes the style as well.
    checked = cursor;
    const visible = await isVisible(cursor);
    if (checked === cursor) canvas.classList.toggle("local-cursor", !visible);
  }
  const observer = new MutationObserver(check);
  observer.observe(canvas, { attributes: true, attributeFilter: ["style"] });
  check();
  return () => {
    observer.disconnect();
    checked = undefined;
    canvas.classList.remove("local-cursor");
  };
}
