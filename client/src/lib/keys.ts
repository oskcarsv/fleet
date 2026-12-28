// Mirror noVNC 1.7 input/keyboard.js on Apple: Command becomes Alt_L,
// Option becomes Mode_switch. sendKey bypasses that translation.
export const mods = { "⌘": 0xffe9, "⌥": 0xff7e, "⌃": 0xffe3, "⇧": 0xffe1 };
type Mod = keyof typeof mods;
export const modNames: Record<Mod, string> = { "⌘": "Command", "⌥": "Option", "⌃": "Control", "⇧": "Shift" };

/** X11 names of the keys that do not write a character, by KeyboardEvent.key. */
export const keysyms = {
  Backspace: 0xff08,
  Tab: 0xff09,
  Enter: 0xff0d,
  Escape: 0xff1b,
  ArrowLeft: 0xff51,
  ArrowUp: 0xff52,
  ArrowRight: 0xff53,
  ArrowDown: 0xff54,
  Delete: 0xffff,
};

/** The Shift that a real keyboard holds for these. macOS may otherwise type "a" for "A". */
const shifted = (char: string) =>
  /[~!@#$%^&*()_+{}|:"<>?]/.test(char) || (char !== char.toLowerCase() && char === char.toUpperCase());

export interface KeyTarget {
  readonly viewOnly: boolean;
  sendKey(keysym: number, code?: string, down?: boolean): void;
}

/** Every key on its way to the Mac passes here, and none does while watching. */
export function createKeys(target: KeyTarget) {
  const held = new Set<number>();
  function chord(modifiers: number[], send: () => void) {
    if (target.viewOnly) return;
    const temporary = modifiers.filter((n) => !held.has(n));
    for (const n of temporary) target.sendKey(n, undefined, true);
    try {
      send();
    } finally {
      for (const n of temporary.reverse()) target.sendKey(n, undefined, false);
    }
  }
  return {
    held: held as ReadonlySet<number>,
    press(keysym: number, modifiers: number[] = []) {
      chord(modifiers, () => target.sendKey(keysym));
    },
    /** Holds or releases a modifier until the next call. */
    toggle(modifier: number) {
      if (target.viewOnly) return;
      const down = !held.has(modifier);
      target.sendKey(modifier, undefined, down);
      if (down) held.add(modifier);
      else held.delete(modifier);
    },
    release() {
      for (const n of held) target.sendKey(n, undefined, false);
      held.clear();
    },
    type(text: string) {
      for (const char of text.replace(/\r\n?/g, "\n")) {
        const n = char.codePointAt(0)!;
        const sym = n === 10 ? keysyms.Enter : n === 9 ? keysyms.Tab : n > 255 ? 0x1000000 + n : n;
        chord(shifted(char) ? [mods["⇧"]] : [], () => target.sendKey(sym));
      }
    },
  };
}
export type Keys = ReturnType<typeof createKeys>;

export interface Command {
  /** As printed on the key, e.g. "⇧⌘Z". */
  keys: string;
  name: string;
  group: string;
  keysym: number;
  modifiers: number[];
  /** Other words that find it. */
  words: string;
}

function command(group: string, keys: string, name: string, keysym: number | string, words = ""): Command {
  const used = (Object.keys(mods) as Mod[]).filter((mod) => keys.includes(mod));
  return {
    keys,
    name,
    group,
    keysym: typeof keysym === "string" ? keysym.charCodeAt(0) : keysym,
    modifiers: used.map((mod) => mods[mod]),
    words,
  };
}

export const commands: Command[] = [
  command("Edit", "⌘Z", "Undo", "z", "deshacer revert"),
  command("Edit", "⇧⌘Z", "Redo", "z", "rehacer repeat"),
  command("Edit", "⌘X", "Cut", "x", "cortar"),
  command("Edit", "⌘C", "Copy", "c", "copiar"),
  command("Edit", "⌘V", "Paste", "v", "pegar"),
  command("Edit", "⌘A", "Select all", "a", "seleccionar todo"),
  command("Edit", "⌘F", "Find", "f", "buscar search"),
  command("Edit", "⌘S", "Save", "s", "guardar"),
  command("Windows and apps", "⌘T", "New tab", "t", "nueva pestaña open"),
  command("Windows and apps", "⌘⇥", "Switch app", keysyms.Tab, "cambiar tab next"),
  command("Windows and apps", "⌘ Space", "Spotlight", 32, "buscar search launch open espacio"),
  command("Windows and apps", "⌃↑", "Mission Control", keysyms.ArrowUp, "windows ventanas up"),
  command("Windows and apps", "⌘M", "Minimize", "m", "minimizar"),
  command("Windows and apps", "⌘H", "Hide app", "h", "ocultar"),
  command("Windows and apps", "⌘W", "Close window", "w", "cerrar ventana pestaña tab"),
  command("Windows and apps", "⌘Q", "Quit app", "q", "salir cerrar close exit"),
  command("Screenshots", "⇧⌘4", "Capture area", "4", "screenshot screen captura pantalla"),
  command(
    "Screenshots",
    "⇧⌘5",
    "Capture tools",
    "5",
    "screenshot screen record video captura grabar pantalla",
  ),
  command("Navigation", "Home", "Start", 0xff50, "inicio top beginning"),
  command("Navigation", "End", "End", 0xff57, "fin bottom"),
  command("Navigation", "PgUp", "Page up", 0xff55, "pagina arriba"),
  command("Navigation", "PgDn", "Page down", 0xff56, "pagina abajo"),
  ...Array.from({ length: 12 }, (_, i) =>
    command("Function keys", "F" + (i + 1), "Function " + (i + 1), 0xffbe + i, "funcion"),
  ),
];

const spoken: Record<Mod, string> = {
  "⌘": "cmd command",
  "⌥": "opt option alt",
  "⌃": "ctrl control",
  "⇧": "shift",
};
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Commands that match every word, best first: exact key or name, name, the rest. */
export function searchCommands(query: string): Command[] {
  const wanted = plain(query)
    .split(/[\s+]+/)
    .filter(Boolean);
  if (!wanted.length) return commands;
  const whole = wanted.join(" ");
  const rank = (c: Command) => {
    const name = plain(c.name);
    // "cmd s" means the S key rather than a word that starts with s.
    const key = plain(c.keys.replace(/[⌘⌥⌃⇧ ]/g, ""));
    return plain(c.keys) === whole || name === whole || key === wanted.at(-1)
      ? 0
      : name.startsWith(whole)
        ? 1
        : 2;
  };
  return commands
    .filter((c) => {
      const modifiers = (Object.keys(mods) as Mod[]).filter((mod) => c.keys.includes(mod));
      const letters = c.keys.replace(/[⌘⌥⌃⇧]/g, " ");
      const words = plain(
        [c.name, c.words, c.group, c.keys, letters, ...modifiers.map((mod) => spoken[mod])].join(" "),
      ).split(/\s+/);
      return wanted.every((term) => words.some((word) => word.startsWith(term)));
    })
    .sort((a, b) => rank(a) - rank(b));
}

export const runCommand = (keys: Keys, c: Command) => keys.press(c.keysym, c.modifiers);
