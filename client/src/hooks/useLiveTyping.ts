import { useLayoutEffect, type RefObject } from "react";
import { keysyms, mods, type Keys } from "../lib/keys";

/** On-screen keyboards type curly quotes, which break commands. */
const straightQuotes = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

/** What on-screen keyboards delete, as the keys that do the same on a Mac. */
function deletion(inputType = ""): [key: number, modifiers: number[]] {
  return [
    inputType.endsWith("Forward") ? keysyms.Delete : keysyms.Backspace,
    inputType.startsWith("deleteWord")
      ? [mods["⌥"]]
      : /^delete(Soft|Hard)Line/.test(inputType)
        ? [mods["⌘"]]
        : [],
  ];
}

/**
 * Sends everything typed in a hidden field to the Mac at once. The field
 * always holds one space, so that Backspace has something to delete.
 */
export function useLiveTyping(
  input: RefObject<HTMLInputElement | null>,
  remote: Keys,
  release: () => void,
  touch: boolean,
): void {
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
    function down(e: KeyboardEvent) {
      handled = "";
      commit = "";
      linePending = false;
      if (composing || e.isComposing || e.key === "Dead") return;
      if (e.metaKey && e.key.toLowerCase() === "v") return;
      const sym = (keysyms as Record<string, number>)[e.key];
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
      remote.press(sym ?? e.key.codePointAt(0)!, modifiers);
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
        if (handled !== "Enter" && (e.type === "beforeinput" || !linePending)) remote.press(keysyms.Enter);
        linePending = e.type === "beforeinput";
        if (linePending)
          window.setTimeout(() => {
            linePending = false;
          }, 0);
        else handled = "";
        return;
      }
      if (e.inputType?.startsWith("delete") || (!value && !text)) {
        if (!["Backspace", "Delete"].includes(handled)) remote.press(...deletion(e.inputType));
      } else if (text !== commit && text !== handled) remote.type(straightQuotes(text));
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
      remote.type(straightQuotes(commit));
      // WebKit can deliver the committed text again just after compositionend.
      window.setTimeout(() => {
        commit = "";
      }, 0);
    }
    function paste(e: ClipboardEvent) {
      e.preventDefault();
      remote.type(e.clipboardData?.getData("text/plain") || "");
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
  }, [remote, touch, input]);
}
