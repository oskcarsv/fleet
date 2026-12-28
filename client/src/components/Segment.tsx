/** A few exclusive choices, all visible. */
export function Segment({
  items,
  value,
  choose,
  label,
}: {
  items: string[];
  value: string;
  choose: (v: string) => void;
  label: string;
}) {
  return (
    <div className="segment" role="group" aria-label={label}>
      <i
        style={{
          width: 100 / items.length + "%",
          transform: "translateX(" + items.indexOf(value) * 100 + "%)",
        }}
      />
      {items.map((item) => (
        <button key={item} aria-pressed={item === value} onClick={() => choose(item)}>
          {item}
        </button>
      ))}
    </div>
  );
}
