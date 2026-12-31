/**
 * noVNC waits for the release of a mouse button on the window. When another
 * app takes the focus during a drag, or the connection ends, that never comes:
 * the button stays down on the Mac, and an invisible layer catches the next
 * click. This lets go in its place, also when it is cleaned up.
 */
export function releaseLostButtons(node: HTMLElement): () => void {
  let held = false,
    place = { clientX: 0, clientY: 0 };
  function follow(e: MouseEvent) {
    if (e.type === "mousedown") held = true;
    place = { clientX: e.clientX, clientY: e.clientY };
  }
  const released = () => (held = false);
  const release = () => held && window.dispatchEvent(new MouseEvent("mouseup", place));
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  node.addEventListener("mousedown", follow, options);
  node.addEventListener("mousemove", follow, options);
  window.addEventListener("mouseup", released, options);
  window.addEventListener("blur", release, { signal: controller.signal });
  return () => {
    release();
    controller.abort();
  };
}
