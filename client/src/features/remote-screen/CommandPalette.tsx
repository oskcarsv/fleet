import { Fragment, useState } from "react";
import { Search } from "lucide-react";
import { commands, keysyms, modNames, mods, runCommand, searchCommands, type Keys } from "../../lib/keys";
import { RepeatButton } from "./RepeatButton";

const arrows = {
  "←": keysyms.ArrowLeft,
  "↑": keysyms.ArrowUp,
  "→": keysyms.ArrowRight,
  "↓": keysyms.ArrowDown,
};

interface Props {
  remote: Keys;
  /** Modifiers that stay down until they are tapped again. */
  held: number[];
  toggle: (modifier: number) => void;
  /** Ready to type in. Not on touch devices, where it would open the keyboard. */
  focused: boolean;
}

/** Every macOS command, searchable. Modifiers and arrows show while not searching. */
export function CommandPalette({ remote, held, toggle, focused }: Props) {
  const [query, setQuery] = useState("");
  const searching = !!query.trim();
  const found = searching ? searchCommands(query) : commands;
  async function typeClipboard() {
    try {
      remote.type(await navigator.clipboard.readText());
    } catch {
      // The browser asked and the user said no.
    }
  }
  return (
    <div className="extras">
      <label className="find">
        <Search />
        <input
          type="search"
          autoFocus={focused}
          aria-label="Search actions"
          placeholder="Search actions"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="go"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQuery("");
            if (e.key === "Enter" && !e.nativeEvent.isComposing && searching && found[0])
              runCommand(remote, found[0]);
          }}
        />
      </label>
      {!searching && (
        <>
          {(Object.keys(mods) as (keyof typeof mods)[]).map((symbol) => (
            <button
              key={symbol}
              aria-pressed={held.includes(mods[symbol])}
              onClick={() => toggle(mods[symbol])}
            >
              {symbol}
              <small>{modNames[symbol]}</small>
            </button>
          ))}
          {Object.entries(arrows).map(([label, keysym]) => (
            <RepeatButton key={label} label={label} send={() => remote.press(keysym)} />
          ))}
          <button className="wide" onClick={typeClipboard}>
            Type this device’s clipboard
          </button>
        </>
      )}
      {found.map((c, i) => (
        <Fragment key={c.keys}>
          {!searching && c.group !== found[i - 1]?.group && <h3>{c.group}</h3>}
          <button onClick={() => runCommand(remote, c)}>
            {c.keys}
            <small>{c.name}</small>
          </button>
        </Fragment>
      ))}
      {!found.length && <p>No matching action.</p>}
    </div>
  );
}
