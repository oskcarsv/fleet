import { useState } from "react";
import type { DeviceId, TmuxSession } from "../../../../shared/types";
import { Loading } from "../../components/Loading";
import { useTmuxSessions } from "../../hooks/useTmuxSessions";

/** The same rule as on the server. */
const valid = /^[A-Za-z0-9_-]{1,64}$/;

export function SessionPicker({ device, start }: { device: DeviceId; start: (session: string) => void }) {
  const { sessions, error, refresh } = useTmuxSessions(device);
  const [name, setName] = useState("");
  return (
    <section className="panel picker">
      <header>
        <h2>Terminal</h2>
        <button className="secondary" onClick={() => start("")}>
          Plain shell
        </button>
      </header>
      <header>
        <h3>tmux sessions</h3>
        <button onClick={refresh}>Refresh</button>
      </header>
      {error ? (
        <p>{error}</p>
      ) : !sessions ? (
        <Loading />
      ) : sessions.length ? (
        sessions.map((s) => <Session key={s.name} session={s} attach={() => start(s.name)} />)
      ) : (
        <p>No sessions running.</p>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid.test(name)) start(name);
        }}
      >
        <input
          className="grow"
          placeholder="Session name"
          aria-label="Session name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button disabled={!valid.test(name)}>Create</button>
      </form>
      <small>Use 1–64 letters, digits, hyphens or underscores.</small>
    </section>
  );
}

function Session({ session: s, attach }: { session: TmuxSession; attach: () => void }) {
  return (
    <header className="item">
      <div>
        {s.name}
        <small>
          {s.windows} {s.windows === 1 ? "window" : "windows"} · {s.attached ? "Attached" : "Detached"}
        </small>
      </div>
      <button disabled={!valid.test(s.name)} onClick={attach}>
        Attach
      </button>
    </header>
  );
}
