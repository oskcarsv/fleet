import { useLayoutEffect, useRef, useState, useEffect, type RefObject } from "react";
import { Keyboard, Sun } from "lucide-react";
import type RFB from "@novnc/novnc";
// Mirror noVNC 1.7 input/keyboard.js on Apple: Command becomes Alt_L,
// Option becomes Mode_switch. sendKey bypasses that translation.
const mods = { "⌘": 0xffe9, "⌥": 0xff7e, "⌃": 0xffe3, "⇧": 0xffe1 };
// The Shift that a real keyboard holds for these. macOS may otherwise type "a" for "A".
const shifted = (char: string) =>
  /[~!@#$%^&*()_+{}|:"<>?]/.test(char) || (char !== char.toLowerCase() && char === char.toUpperCase());
function Repeat({ label, send }: { label: string; send: () => void }) {
  const timer = useRef(0),
    repeating = useRef(false);
  function stop() {
    clearTimeout(timer.current);
  }
  useEffect(() => {
    window.addEventListener("blur", stop);
    return () => {
      stop();
      window.removeEventListener("blur", stop);
    };
  }, []);
  return (
    <button
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        repeating.current = false;
        function repeat() {
          repeating.current = true;
          send();
          timer.current = window.setTimeout(repeat, 80);
        }
        timer.current = window.setTimeout(repeat, 420);
      }}
      onPointerUp={stop}
      onLostPointerCapture={stop}
      onPointerCancel={stop}
      onClick={(e) => {
        if (!e.detail || !repeating.current) send();
      }}
    >
      {label}
    </button>
  );
}
export function Dock({
  rfb,
  input,
  touch,
  wake,
  expanded,
  toggle,
}: {
  rfb: RFB;
  input: RefObject<HTMLInputElement | null>;
  touch: boolean;
  wake: () => void;
  expanded: boolean;
  toggle: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const held = useRef(new Set<number>()),
    [keys, setKeys] = useState<number[]>([]);
  function release() {
    for (const n of held.current) rfb.sendKey(n, undefined, false);
    held.current.clear();
    setKeys([]);
  }
  useLayoutEffect(() => {
    window.addEventListener("blur", release);
    return () => {
      release();
      window.removeEventListener("blur", release);
    };
  }, [rfb]);
  function chord(modifiers: number[], send: () => void) {
    const temporary = modifiers.filter((n) => !held.current.has(n));
    for (const n of temporary) rfb.sendKey(n, undefined, true);
    try {
      send();
    } finally {
      for (const n of temporary.reverse()) rfb.sendKey(n, undefined, false);
    }
  }
  function shortcut(mod: number, key: number) {
    chord([mod], () => rfb.sendKey(key));
  }
  function type(text: string, paste = false) {
    if (!paste) text = text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
    for (const char of text.replace(/\r\n?/g, "\n")) {
      const n = char.codePointAt(0)!;
      const sym = n === 10 ? 0xff0d : n === 9 ? 0xff09 : n > 255 ? 0x1000000 + n : n;
      chord(shifted(char) ? [mods["⇧"]] : [], () => rfb.sendKey(sym));
    }
  }
  useLayoutEffect(() => {
    if (!input.current) return;
    const field = input.current;
    const sentinel = " ";
    function reset() {
      field.value = sentinel;
      field.setSelectionRange(1, 1);
    }
    reset();
    let composing = false,
      commit = "",
      handled = "",
      linePending = false;
    const special: Record<string, number> = {
      Escape: 0xff1b,
      Tab: 0xff09,
      ArrowLeft: 0xff51,
      ArrowUp: 0xff52,
      ArrowRight: 0xff53,
      ArrowDown: 0xff54,
      Delete: 0xffff,
      Enter: 0xff0d,
      Backspace: 0xff08,
    };
    function down(e: KeyboardEvent) {
      handled = "";
      commit = "";
      linePending = false;
      if (composing || e.isComposing || e.key === "Dead") return;
      if (e.metaKey && e.key.toLowerCase() === "v") return;
      const sym = special[e.key];
      // ⌥ alone writes characters such as @ on some layouts, so those arrive as input.
      const shortcutChar = (e.metaKey || e.ctrlKey) && e.key.length === 1;
      if (!sym && !shortcutChar) return;
      e.preventDefault();
      handled = e.key;
      const modifiers = [];
      if (e.metaKey) modifiers.push(mods["⌘"]);
      if (e.ctrlKey) modifiers.push(mods["⌃"]);
      if (e.altKey) modifiers.push(mods["⌥"]);
      if (e.shiftKey) modifiers.push(mods["⇧"]);
      chord(modifiers, () => rfb.sendKey(sym ?? e.key.codePointAt(0)!));
      reset();
    }
    function edit(e: InputEvent) {
      if (composing) return;
      if (e.isComposing) {
        reset();
        return;
      }
      const line = e.inputType === "insertLineBreak" || e.inputType === "insertParagraph";
      // A single-line input can receive beforeinput with no subsequent input.
      if (e.type === "beforeinput" && !line) return;
      e.preventDefault();
      const value = field.value;
      const text = e.data ?? value.replace(/^ /, "");
      reset();
      if (line) {
        if (handled !== "Enter" && (e.type === "beforeinput" || !linePending)) rfb.sendKey(0xff0d);
        linePending = e.type === "beforeinput";
        if (linePending)
          window.setTimeout(() => {
            linePending = false;
          }, 0);
        else handled = "";
        return;
      }
      if (e.inputType?.startsWith("delete") || (!value && !text)) {
        if (!["Backspace", "Delete"].includes(handled)) rfb.sendKey(0xff08);
      } else if (text !== commit && text !== handled) type(text);
      handled = "";
      commit = "";
    }
    function up() {
      handled = "";
    }
    function start() {
      composing = true;
      commit = "";
    }
    function end(e: CompositionEvent) {
      if (!composing) return;
      composing = false;
      commit = e.data;
      reset();
      type(commit);
      // WebKit can deliver the committed text again just after compositionend.
      window.setTimeout(() => {
        commit = "";
      }, 0);
    }
    function paste(e: ClipboardEvent) {
      e.preventDefault();
      type(e.clipboardData?.getData("text/plain") || "", true);
      reset();
    }
    function blur() {
      release();
      reset();
      composing = false;
      handled = "";
      commit = "";
    }
    const controller = new AbortController();
    const options = { signal: controller.signal };
    field.addEventListener("keydown", down, options);
    field.addEventListener("keyup", up, options);
    field.addEventListener("beforeinput", edit, options);
    field.addEventListener("input", edit as EventListener, options);
    field.addEventListener("compositionstart", start, options);
    field.addEventListener("compositionend", end, options);
    field.addEventListener("paste", paste, options);
    field.addEventListener("blur", blur, options);
    return () => controller.abort();
  }, [rfb, touch, input]);
  async function pasteLocal() {
    try {
      const text = await navigator.clipboard.readText();
      type(text, true);
    } catch {}
  }
  return (
    <div className="dock">
      {touch && (
        <input
          className="remote-keyboard"
          ref={input}
          aria-label="Remote keyboard"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="enter"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
      )}
      <div className="keys">
        {touch && (
          <button
            aria-pressed={focused}
            onClick={() =>
              focused ? input.current?.blur() : input.current?.focus({ preventScroll: true })
            }
          >
            <Keyboard />
            Keyboard
          </button>
        )}
        <button className="primary" onClick={() => rfb.sendKey(0xff0d)}>
          Enter ↵
        </button>
        <Repeat label="⌫ Delete" send={() => rfb.sendKey(0xff08)} />
        {Object.entries({ Esc: 0xff1b, Tab: 0xff09, Space: 32 }).map(([name, n]) => (
          <button key={name} onClick={() => rfb.sendKey(n)}>
            {name}
          </button>
        ))}
        <button
          onClick={() => {
            wake();
            if (!held.current.has(mods["⇧"])) rfb.sendKey(mods["⇧"]);
          }}
        >
          <Sun />
          Wake
        </button>
        <button aria-expanded={expanded} onClick={toggle}>
          {expanded ? "Less" : "More"}
        </button>
      </div>
      {expanded && (
        <div className="extras">
          {Object.entries(mods).map(([name, n], i) => (
            <button
              key={name}
              aria-pressed={keys.includes(n)}
              onClick={() => {
                const down = !held.current.has(n);
                rfb.sendKey(n, undefined, down);
                if (down) held.current.add(n);
                else held.current.delete(n);
                setKeys([...held.current]);
              }}
            >
              {name}
              <small>{["Command", "Option", "Control", "Shift"][i]}</small>
            </button>
          ))}
          {["←", "↑", "→", "↓"].map((label, i) => (
            <Repeat key={label} label={label} send={() => rfb.sendKey(0xff51 + i)} />
          ))}
          {Object.entries({ "⌘ Space": 32, "⌘ Tab": 0xff09, "⌘ C": 99, "⌘ V": 118, "⌃ ↑": 0xff52 }).map(
            ([label, n], i) => (
              <button key={label} onClick={() => shortcut(i === 4 ? mods["⌃"] : mods["⌘"], n)}>
                {label}
                <small>{["Spotlight", "Switch app", "Copy", "Mac paste", "Mission Control"][i]}</small>
              </button>
            ),
          )}
          <button onClick={pasteLocal}>Paste</button>
          <details>
            <summary>Close or quit…</summary>
            <button onClick={() => shortcut(mods["⌘"], 119)}>⌘ W · Close window</button>
            <button onClick={() => shortcut(mods["⌘"], 113)}>⌘ Q · Quit app</button>
          </details>
        </div>
      )}
    </div>
  );
}
