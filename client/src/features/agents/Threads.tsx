import { useEffect, useState } from "react";
import type { DeviceId, T3Thread } from "../../../../shared/types";
import { relativeTime } from "../../lib/format";
import { TerminalLink } from "./TerminalLink";

const states = { running: "Running", waiting: "Needs you", failed: "Failed", idle: "Idle" };
const SHOWN = 5;

export function Threads({ threads, host }: { threads: T3Thread[]; host: DeviceId }) {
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
        {(all ? threads : threads.slice(0, SHOWN)).map((thread) => (
          <ThreadRow key={thread.id} thread={thread} host={host} now={now} />
        ))}
        {threads.length > SHOWN && (
          <button aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show less" : "Show all"}
          </button>
        )}
      </section>
    </>
  );
}

function ThreadRow({ thread, host, now }: { thread: T3Thread; host: DeviceId; now: number }) {
  const title = <strong className="thread-title">{thread.title}</strong>;
  return (
    <div className="compact-row">
      <div className="grow">
        {thread.url ? (
          <a className="thread-open" target="_blank" rel="noopener noreferrer" href={thread.url}>
            {title} ↗
          </a>
        ) : (
          title
        )}
        <small className="ellipsis">{[thread.project, thread.branch].filter(Boolean).join(" · ")}</small>
      </div>
      <div className="thread-info">
        <small className={"good " + thread.status}>{states[thread.status]}</small>
        <small>
          <time dateTime={thread.lastActiveAt}>{relativeTime(thread.lastActiveAt, now)}</time>
        </small>
      </div>
      {thread.folder && <TerminalLink host={host} folder={thread.folder} />}
    </div>
  );
}
