import { useState } from "react";
import { RotateCw, SquareTerminal } from "lucide-react";
import type { TmuxKillRequest, TmuxSession } from "../../../../shared/types";
import { Loading } from "../../components/Loading";
import { useTmuxSessions } from "../../hooks/useTmuxSessions";
import { api, message } from "../../lib/api";
import { macNames, type MacId } from "../../lib/devices";
import { ask, toast } from "../../lib/feedback";
import { relativeTime } from "../../lib/format";
import { newSessionName, sessionName, validSession } from "../../lib/sessions";

interface Props {
  device: MacId;
  /** An empty name opens a regular terminal. create: the session must not exist yet. */
  start: (session: string, create?: boolean) => void;
}

export function SessionPicker({ device, start }: Props) {
  const { sessions, error, refresh } = useTmuxSessions(device);
  const mac = macNames[device];
  async function kill(session: string) {
    if (!(await ask(`Kill “${session}”? Everything running in it stops.`, "Kill session"))) return;
    try {
      await api("tmux/kill", { deviceId: device, session, confirm: true } satisfies TmuxKillRequest);
    } catch (e) {
      toast(message(e));
    }
    refresh();
  }
  return (
    <div className="picker">
      <section className="panel">
        <h2>Regular terminal</h2>
        <p>A command line on {mac}. It closes when you leave this page.</p>
        <button className="primary" onClick={() => start("")}>
          <SquareTerminal />
          Open terminal
        </button>
      </section>
      <section className="panel">
        <header>
          <h2>Sessions that keep running</h2>
          <button aria-label="Refresh sessions" title="Refresh" onClick={refresh}>
            <RotateCw />
          </button>
        </header>
        <p>
          A tmux session stays open on {mac} after you close Fleet, so long jobs carry on. Attach to it again
          from any of your devices.
        </p>
        <NewSession taken={sessions?.map((s) => s.name)} start={start} />
        {error ? (
          <p role="status">{error}</p>
        ) : !sessions ? (
          <Loading />
        ) : sessions.length ? (
          <ul>
            {sessions.map((s) => (
              <Session key={s.name} session={s} attach={() => start(s.name)} kill={() => kill(s.name)} />
            ))}
          </ul>
        ) : (
          <p>No sessions yet.</p>
        )}
      </section>
    </div>
  );
}

function NewSession({ taken, start }: { taken?: string[]; start: Props["start"] }) {
  const [typed, setTyped] = useState("");
  const name = sessionName(typed);
  const problem =
    name && !validSession(name)
      ? "Use up to 64 letters, digits, hyphens or underscores."
      : taken?.includes(name)
        ? "This session already exists. Attach to it below."
        : "";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) start(name || newSessionName(taken), true);
      }}
    >
      <div className="row">
        <input
          className="grow"
          placeholder="Name (optional)"
          aria-label="Session name, optional"
          aria-describedby="session-problem"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <button className="secondary" disabled={!!problem}>
          New session
        </button>
      </div>
      <small id="session-problem" role="status">
        {problem}
      </small>
    </form>
  );
}

function Session({
  session: s,
  attach,
  kill,
}: {
  session: TmuxSession;
  attach: () => void;
  kill: () => void;
}) {
  // tmux allows names that Fleet does not pass to a shell.
  const usable = validSession(s.name);
  return (
    <li className="compact-row">
      <div className="grow">
        <strong className="ellipsis">{s.name}</strong>
        <small>
          {usable
            ? [
                s.attached ? "Open somewhere" : "Running in the background",
                s.windows + (s.windows === 1 ? " window" : " windows"),
                "started " + relativeTime(s.createdAt, Date.now()).toLowerCase(),
              ].join(" · ")
            : "Fleet can’t open this name. Rename it in tmux."}
        </small>
      </div>
      <button aria-label={"Kill " + s.name} disabled={!usable} onClick={kill}>
        Kill
      </button>
      <button className="secondary" aria-label={"Attach to " + s.name} disabled={!usable} onClick={attach}>
        Attach
      </button>
    </li>
  );
}
