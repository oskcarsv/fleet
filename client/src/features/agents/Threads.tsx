import { useEffect, useState } from "react";
import { Cpu, MessageSquare } from "lucide-react";
import type { DeviceId, T3State, T3Thread } from "../../../../shared/types";
import { isLive } from "../../lib/agents";
import { relativeTime } from "../../lib/format";
import { MessageDialog } from "./MessageDialog";
import { ProviderIcon } from "./ProviderIcon";
import { TerminalLink } from "./TerminalLink";

const states = { running: "Running", waiting: "Needs you", failed: "Failed", idle: "" };
const IDLE_SHOWN = 3;

interface Props {
  t3: T3State;
  host: DeviceId;
  /** Ids of the processes that run the threads, by thread. */
  links: Map<string, string>;
  showProcess: (id: string) => void;
}

export function Threads({ t3, host, links, showProcess }: Props) {
  const [all, setAll] = useState(false),
    [now, setNow] = useState(Date.now),
    /** Kept here, because a row moves when its thread starts or ends a turn. */
    [writing, setWriting] = useState<T3Thread>();
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const running = t3.threads.filter(isLive),
    idle = t3.threads.filter((thread) => !isLive(thread));
  const row = (thread: T3Thread) => (
    <ThreadRow
      key={thread.id}
      thread={thread}
      host={host}
      now={now}
      write={() => setWriting(thread)}
      showProcess={links.has(thread.id) ? () => showProcess(links.get(thread.id)!) : undefined}
    />
  );
  return (
    <>
      {(t3.url || t3.threads.length > 0) && (
        <header>
          <h2>T3 Code threads</h2>
          {t3.url && (
            <a className="button" target="_blank" rel="noopener noreferrer" href={t3.url}>
              Open T3 Code ↗
            </a>
          )}
        </header>
      )}
      {running.length > 0 && (
        <section className="panel compact-list running">
          <h3>
            Running <small>{running.length}</small>
          </h3>
          {running.map(row)}
        </section>
      )}
      {idle.length > 0 && (
        <section className="panel compact-list idle">
          <h3>
            Idle <small>{idle.length}</small>
          </h3>
          {(all ? idle : idle.slice(0, IDLE_SHOWN)).map(row)}
          {idle.length > IDLE_SHOWN && (
            <button aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show less" : "Show all"}
            </button>
          )}
        </section>
      )}
      {writing && (
        <MessageDialog
          // A failed reading lists no threads. That must not lose what was typed.
          thread={t3.threads.find((thread) => thread.id === writing.id) ?? writing}
          close={() => setWriting(undefined)}
        />
      )}
    </>
  );
}

function ThreadRow({
  thread,
  host,
  now,
  write,
  showProcess,
}: {
  thread: T3Thread;
  host: DeviceId;
  now: number;
  write: () => void;
  /** Absent when its process is not known for certain. */
  showProcess?: () => void;
}) {
  const title = <strong className="thread-title">{thread.title}</strong>;
  const runs = [thread.agent, thread.model].filter(Boolean).join(" · ");
  return (
    <div className="compact-row work-row">
      <ProviderIcon provider={thread.provider} title={runs} />
      <div className="grow">
        {thread.url ? (
          <a target="_blank" rel="noopener noreferrer" href={thread.url}>
            {title}
          </a>
        ) : (
          title
        )}
        <small>
          {states[thread.status] && (
            <span className={"state " + thread.status}>{states[thread.status]} · </span>
          )}
          <time dateTime={thread.lastActiveAt}>{relativeTime(thread.lastActiveAt, now)}</time>
          {runs && " · " + runs}
        </small>
        <small className="ellipsis">{[thread.project, thread.branch].filter(Boolean).join(" · ")}</small>
      </div>
      {showProcess && (
        <button
          aria-label={"Show the process of " + thread.title}
          title="Show its process"
          onClick={showProcess}
        >
          <Cpu />
        </button>
      )}
      {thread.folder && <TerminalLink host={host} folder={thread.folder} />}
      <button aria-label={"Message to " + thread.title} title="Send a message" onClick={write}>
        <MessageSquare />
      </button>
    </div>
  );
}
