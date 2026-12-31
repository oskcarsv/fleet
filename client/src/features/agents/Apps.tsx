import { useState } from "react";
import type { ActionResponse, AppRequest, HostApp } from "../../../../shared/types";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useHostApps } from "../../hooks/useHostApps";
import { api, message } from "../../lib/api";
import { toast } from "../../lib/feedback";
import { ProviderIcon } from "./ProviderIcon";
import { ThreadsWarning } from "./ThreadsWarning";

/** The coding apps installed on the host, to open and quit. */
export function Apps() {
  const { apps, refresh } = useHostApps();
  const [chosen, setChosen] = useState<HostApp>(),
    [busy, setBusy] = useState(""),
    [warned, setWarned] = useState(false);
  if (!apps?.length) return null;
  const quits = chosen?.running;
  // The question stays the one that was asked: a button must not change under the finger.
  const outdated = chosen && apps.find((app) => app.bundleId === chosen.bundleId)?.running !== quits;
  const runsThreads = quits && chosen.provider === "t3";

  async function act(app: HostApp) {
    const action = app.running ? "quit" : "open";
    setChosen(undefined);
    setBusy(app.bundleId);
    try {
      const request: AppRequest = {
        bundleId: app.bundleId,
        action,
        confirm: true,
        ...(warned && { stopThreads: true }),
      };
      const { running } = await api<ActionResponse>("apps", request);
      if (action === "quit" && running) toast(app.name + " is still open. It may be asking something.");
      else toast(app.name + (running ? " is open" : action === "quit" ? " has quit" : " is starting"));
    } catch (e) {
      toast(message(e));
    } finally {
      await refresh();
      setBusy("");
    }
  }
  return (
    <>
      <header>
        <h2>Apps</h2>
      </header>
      <section className="panel compact-list apps">
        {apps.map((app) => (
          <div className="compact-row work-row" key={app.bundleId}>
            <ProviderIcon provider={app.provider} bundleId={app.bundleId} title={app.name} />
            <div className="grow">
              <strong>{app.name}</strong>
              <small>{app.running ? <span className="state">Open</span> : "Not open"}</small>
            </div>
            <button
              className="labelled"
              disabled={!!busy}
              aria-label={(app.running ? "Quit " : "Open ") + app.name}
              onClick={() => {
                setWarned(false);
                setChosen(app);
              }}
            >
              {busy === app.bundleId ? "Wait" : app.running ? "Quit" : "Open"}
            </button>
          </div>
        ))}
      </section>
      {chosen && (
        <ConfirmDialog
          title={(quits ? "Quit " : "Open ") + chosen.name + "?"}
          action={quits ? "Quit app" : "Open app"}
          disabled={outdated || (runsThreads && !warned)}
          close={() => setChosen(undefined)}
          confirm={() => void act(chosen)}
        >
          <p>
            {quits
              ? "The app is asked to quit, as with ⌘Q. It may ask to save on the Mac’s screen."
              : "The app opens on the host’s screen."}
            {quits && chosen.name === "Terminal" && " What runs in its windows ends, except tmux sessions."}
          </p>
          {outdated && (
            <p className="warn" role="status">
              {quits ? "It is no longer open." : "It is already open."}
            </p>
          )}
          {runsThreads && <ThreadsWarning accepted={warned} accept={setWarned} />}
        </ConfirmDialog>
      )}
    </>
  );
}
