import { size } from "../lib/format";

/** A share of something, as a thin bar with its value. */
export function Meter({ name, value, percent }: { name: string; value: string; percent: number }) {
  return (
    <div className="meter">
      <span>{name}</span>
      <code>{value}</code>
      <progress
        data-level={percent > 90 ? "high" : percent > 80 ? "warm" : undefined}
        aria-label={name}
        max="100"
        value={percent || 0}
      />
    </div>
  );
}

export const share = (used: number, total: number) => ({
  value: size(used) + " / " + size(total),
  percent: (100 * used) / total,
});
