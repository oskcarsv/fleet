import { useState, type RefObject } from "react";
import { Keyboard, Sun } from "lucide-react";
import { useLiveTyping } from "../../hooks/useLiveTyping";
import { useRemoteKeys } from "../../hooks/useRemoteKeys";
import { keysyms, mods, type KeyTarget } from "../../lib/keys";
import { CommandPalette } from "./CommandPalette";
import { RepeatButton } from "./RepeatButton";

const plainKeys = { Esc: keysyms.Escape, Tab: keysyms.Tab, Space: 32 };

interface Props {
  target: KeyTarget;
  /** Hidden field that opens the on-screen keyboard. */
  input: RefObject<HTMLInputElement | null>;
  touch: boolean;
  /** Extra work for Wake, such as moving the pointer a little. */
  wake: () => void;
  expanded: boolean;
  toggle: () => void;
}

/** Keys below or beside the picture. Exists only while in control. */
export function Dock({ target, input, touch, wake, expanded, toggle }: Props) {
  const { remote, held, toggle: toggleModifier, release } = useRemoteKeys(target);
  const [focused, setFocused] = useState(false);
  useLiveTyping(input, remote, release, touch);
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
            onClick={() => (focused ? input.current?.blur() : input.current?.focus({ preventScroll: true }))}
          >
            <Keyboard />
            Keyboard
          </button>
        )}
        <button className="primary" onClick={() => remote.press(keysyms.Enter)}>
          Enter ↵
        </button>
        <RepeatButton label="⌫ Delete" send={() => remote.press(keysyms.Backspace)} />
        {Object.entries(plainKeys).map(([name, keysym]) => (
          <button key={name} onClick={() => remote.press(keysym)}>
            {name}
          </button>
        ))}
        <button
          onClick={() => {
            wake();
            if (!remote.held.has(mods["⇧"])) remote.press(mods["⇧"]);
          }}
        >
          <Sun />
          Wake
        </button>
        <button aria-expanded={expanded} onClick={toggle}>
          {expanded ? "Less" : "More"}
        </button>
      </div>
      {expanded && <CommandPalette remote={remote} held={held} toggle={toggleModifier} focused={!touch} />}
    </div>
  );
}
