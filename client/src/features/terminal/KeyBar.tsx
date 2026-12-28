const keys = {
  Enter: "\r",
  Delete: "\x7f",
  Esc: "\x1b",
  Tab: "\t",
  "Ctrl+C": "\x03",
  "Ctrl+D": "\x04",
};
const arrows = { "←": "D", "↓": "B", "↑": "A", "→": "C" };
/** Sent after the tmux prefix, Ctrl+B. */
const tmux = {
  "New window": "c",
  Next: "n",
  Previous: "p",
  "Split ↔": "%",
  "Split ↕": '"',
  Detach: "d",
};

interface Props {
  ctrl: boolean;
  toggleCtrl: () => void;
  input: (text: string) => void;
  arrow: (letter: string) => void;
  paste: () => void;
}

/** Keys that an on-screen keyboard lacks. Tapping them keeps the keyboard open. */
export function KeyBar({ ctrl, toggleCtrl, input, arrow, paste }: Props) {
  return (
    <div className="bar" onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => e.preventDefault()}>
      <button aria-pressed={ctrl} onClick={toggleCtrl}>
        Ctrl
      </button>
      {Object.entries(keys).map(([name, text]) => (
        <button key={name} onClick={() => input(text)}>
          {name}
        </button>
      ))}
      {Object.entries(arrows).map(([name, letter]) => (
        <button key={name} onClick={() => arrow(letter)}>
          {name}
        </button>
      ))}
      <button onClick={paste}>Paste</button>
      {Object.entries(tmux).map(([name, letter]) => (
        <button key={name} onClick={() => input("\x02" + letter)}>
          {name}
        </button>
      ))}
    </div>
  );
}
