import type { TrafficSample } from "../../../../shared/types";
import { size } from "../../lib/format";

/** Sent and received over the last minutes, on one scale. */
export function Sparkline({ history }: { history: TrafficSample[] }) {
  if (!history.length) return null;
  const times = history.map((sample) => Date.parse(sample.at));
  const span = times[times.length - 1] - times[0];
  const peak = Math.max(...history.map((s) => Math.max(s.sent, s.received)));
  const y = (rate: number) => 38 - (36 * rate) / (peak || 1);
  const latest = history[history.length - 1];
  const period = span ? `Last ${Math.round(span / 1000)} seconds` : "First reading";
  const label = `${period}. Peak ${size(peak)}/s. Latest sent ${size(latest.sent)}/s, received ${size(latest.received)}/s.`;
  return (
    <svg
      className="traffic-chart"
      viewBox="0 0 300 40"
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      {(["sent", "received"] as const).map((key) => {
        if (history.length === 1) {
          return <circle key={key} className={key} cx="299" cy={y(latest[key])} r="1" />;
        }
        const points = history.map((sample, i) => {
          const x = span ? (300 * (times[i] - times[0])) / span : 300;
          return `${x},${y(sample[key])}`;
        });
        return (
          <polyline key={key} className={key} points={points.join(" ")} vectorEffect="non-scaling-stroke" />
        );
      })}
    </svg>
  );
}
