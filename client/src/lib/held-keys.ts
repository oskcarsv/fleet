const flags = { Meta: "metaKey", Control: "ctrlKey", Alt: "altKey", Shift: "shiftKey" } as const;

type InputState = Pick<KeyboardEvent, "type" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & {
  code?: string;
};

/**
 * Keys that count as held but no longer are. The release gets lost when macOS
 * takes a shortcut such as ⌘Tab, and always for a letter let go while ⌘ is down.
 */
export function staleKeys(held: Iterable<string>, now: InputState): string[] {
  return [...held].filter((code) => {
    if (code === now.code) return false;
    const modifier = (Object.keys(flags) as (keyof typeof flags)[]).find((name) => code.startsWith(name));
    return modifier ? !now[flags[modifier]] : now.type === "keyup" && !!now.code?.startsWith("Meta");
  });
}

/**
 * Keeps the keys that count as held on the Mac equal to the ones really held.
 * Releases those that nobody holds any more, also when the picture loses the focus.
 */
export function syncHeldKeys(canvas: HTMLCanvasElement): () => void {
  const held = new Set<string>();
  function release(codes: string[]) {
    for (const code of codes) {
      held.delete(code);
      canvas.dispatchEvent(new KeyboardEvent("keyup", { code }));
    }
  }
  function follow(e: KeyboardEvent | MouseEvent) {
    if (!e.isTrusted) return;
    release(staleKeys(held, e));
    if (!(e instanceof KeyboardEvent)) return;
    // noVNC takes both the press and the release of Caps Lock for a full press.
    if (e.type === "keydown" && e.code !== "CapsLock") held.add(e.code);
    if (e.type === "keyup") held.delete(e.code);
    if (e.type === "keydown" && e.metaKey && /^(Shift|Control|Alt)/.test(e.code)) {
      // While ⌘ is down noVNC lets go of every other key at once, which would
      // turn ⌘⇧Z into ⌘Z. macOS does report the release of these.
      e.preventDefault();
      e.stopPropagation();
      const { key, code, location } = e;
      canvas.dispatchEvent(new KeyboardEvent("keydown", { key, code, location, cancelable: true }));
    }
  }
  const blur = () => release([...held]);
  // Captured on the way down, so that it runs before noVNC sees the event.
  const parent = canvas.parentElement!;
  const types = ["keydown", "keyup", "mousedown", "mousemove"] as const;
  for (const type of types) parent.addEventListener(type, follow, true);
  canvas.addEventListener("blur", blur);
  return () => {
    for (const type of types) parent.removeEventListener(type, follow, true);
    canvas.removeEventListener("blur", blur);
  };
}
