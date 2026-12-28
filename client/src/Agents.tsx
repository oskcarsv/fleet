import type { DeviceId, T3Thread } from "../../shared/types";
import { useState, useEffect } from "react";
import { GitBranch } from "lucide-react";
import { Loading, duration, type Fleet } from "./common";
import { Menu } from "./ui";
const marks = {
  t3: "M3 6l9-4 9 4-9 4z M3 12l9 4 9-4 M3 18l9 4 9-4",
  codex: "M8 5L2 12l6 7 M16 5l6 7-6 7 M14 3l-4 18",
  claude: "M3 16L8 5l4 14 4-14 5 11 M3 12h18",
  antigravity: "M2 18L12 3l10 15-10-4z M8 20h8",
  other: "M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10",
};
const labels = { stalled: "Possibly Stalled", active: "Active", idle: "Idle" };
const states = { running: "Running", waiting: "Needs you", failed: "Failed", idle: "Idle" };
function relative(date: string, now: number) {
  const minutes = Math.floor((now - Date.parse(date)) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + " min ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + " hr ago";
  const days = Math.floor(minutes / 1440);
  return days + (days === 1 ? " day ago" : " days ago");
}
function TerminalLink({ host, folder }: { host: DeviceId; folder: string }) {
  return (
    <a
      className="button folder-link"
      title={folder}
      href={"#terminal/" + host + "/" + encodeURIComponent(folder)}
    >
      Terminal
    </a>
  );
}
function Threads({ threads, host }: { threads: T3Thread[]; host: DeviceId }) {
  const [all, setAll] = useState(false),
    [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <h2>T3 Code threads</h2>
      <section className="panel compact-list">
        {(all ? threads : threads.slice(0, 5)).map((thread) => {
          const title = <strong className="thread-title">{thread.title}</strong>;
          return (
            <div className="compact-row" key={thread.id}>
              <div className="grow">
                {thread.url ? (
                  <a className="thread-open" target="_blank" rel="noopener noreferrer" href={thread.url}>
                    {title} ↗
                  </a>
                ) : (
                  title
                )}
                <small className="ellipsis">
                  {[thread.project, thread.branch].filter(Boolean).join(" · ")}
                </small>
              </div>
              <div className="thread-info">
                <small className={"good " + thread.status}>{states[thread.status]}</small>
                <small>
                  <time dateTime={thread.lastActiveAt}>{relative(thread.lastActiveAt, now)}</time>
                </small>
              </div>
              {thread.folder && <TerminalLink host={host} folder={thread.folder} />}
            </div>
          );
        })}
        {threads.length > 5 && (
          <button aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show less" : "Show all"}
          </button>
        )}
      </section>
    </>
  );
}
export function Agents({ agents, t3, devices }: Fleet) {
  const host = devices?.find((d) => d.isHost)?.id ?? "mac-mini";
  return (
    <>
      {t3 && t3.threads.length > 0 && <Threads threads={t3.threads} host={host} />}
      <h2>Processes</h2>
      <Processes agents={agents} host={host} />
    </>
  );
}
function Processes({ agents, host }: { agents: Fleet["agents"]; host: DeviceId }) {
  const [health, setHealth] = useState(""),
    [provider, setProvider] = useState("");
  if (!agents) return <Loading />;
  const list = agents
    .filter((a) => (!health || health === a.health) && (!provider || provider === a.provider))
    .sort((a, b) => Number(b.health === "stalled") - Number(a.health === "stalled"));
  return (
    <>
      <div className="row">
        <Menu
          label="Provider"
          items={{
            "": "All providers (" + agents.length + ")",
            ...Object.fromEntries(agents.map((a) => [a.provider, a.provider])),
          }}
          value={provider}
          choose={setProvider}
        />
        <Menu
          label="Health"
          items={{
            "": "All states",
            ...Object.fromEntries(
              Object.entries(labels).map(([k, v]) => [
                k,
                v + " (" + agents.filter((a) => a.health === k).length + ")",
              ]),
            ),
          }}
          value={health}
          choose={setHealth}
        />
      </div>
      <div className="grid">
        {list.map((a) => (
          <article className="panel" key={a.id}>
            <header>
              <h2>
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                >
                  <path d={marks[a.provider]} />
                </svg>{" "}
                {a.name}
              </h2>
              <span
                className={
                  "badge " + (a.health === "active" ? "good" : a.health === "stalled" ? "warn" : "")
                }
              >
                {labels[a.health]}
              </span>
            </header>
            {a.project && <small className="ellipsis">{a.project}</small>}
            {a.branch && (
              <p className="ellipsis">
                <GitBranch /> {a.branch}
              </p>
            )}
            <small>
              CPU {a.cpuPercent}% · {a.memMb} MB · Up {duration(a.uptimeSeconds)}
            </small>
            {a.folder && <TerminalLink host={host} folder={a.folder} />}
            <details>
              <summary>Command</summary>
              <pre>{a.command}</pre>
            </details>
          </article>
        ))}
      </div>
      {!list.length && <p>No matching agents.</p>}
    </>
  );
}
