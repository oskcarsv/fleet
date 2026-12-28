import { Suspense, lazy } from "react";
import { X } from "lucide-react";
import { Feedback } from "./components/Feedback";
import { Loading } from "./components/Loading";
import { Menu } from "./components/Menu";
import { Navigation } from "./components/Navigation";
import { ThemeButton, useAppearance } from "./components/ThemeButton";
import { Agents } from "./features/agents/Agents";
import { Files } from "./features/files/Files";
import { Overview } from "./features/overview/Overview";
import { useDarkTheme } from "./hooks/useDarkTheme";
import { useFleet } from "./hooks/useFleet";
import { useRoute } from "./hooks/useRoute";
import { useViewport } from "./hooks/useViewport";
import { macNames, type MacId } from "./lib/devices";

// These bring noVNC and xterm.js, so they load on first use.
const RemoteScreen = lazy(() => import("./features/remote-screen/RemoteScreen"));
const Terminal = lazy(() => import("./features/terminal/Terminal"));

export function App() {
  const fleet = useFleet();
  const { page, device, folder, clearFolder, openDevice } = useRoute();
  const dark = useDarkTheme();
  const theme = useAppearance();
  useViewport();

  const themeButton = <ThemeButton {...theme} />;
  const session = page === "Screen" || page === "Terminal";
  return (
    <>
      <Feedback />
      <Navigation current={page} status={fleet.status} host={fleet.devices?.find((d) => d.isHost)}>
        {themeButton}
      </Navigation>
      <main className={session ? "session" : ""}>
        <div className="content">
          <header>
            <h1>{page}</h1>
            {(session || page === "Files") && (
              <Menu label="Device" value={device} items={macNames} choose={(id) => openDevice(id as MacId)} />
            )}
            {page === "Agents" && fleet.t3?.url && (
              <a className="button" target="_blank" rel="noopener noreferrer" href={fleet.t3.url}>
                Open T3 Code ↗
              </a>
            )}
            {themeButton}
          </header>
          {fleet.status !== "Live" && <small role="status">{fleet.status}</small>}
          {fleet.notice && (
            <header role="alert">
              {fleet.notice}
              <button aria-label="Dismiss" onClick={() => fleet.setNotice("")}>
                <X />
              </button>
            </header>
          )}
          <Suspense fallback={<Loading />}>
            {page === "Fleet" && <Overview {...fleet} />}
            {page === "Agents" && <Agents {...fleet} />}
            {page === "Files" && <Files {...fleet} device={device} />}
            {page === "Screen" && (
              <RemoteScreen key={device} device={device} syncing={!!fleet.clipboard?.macSyncEnabled} />
            )}
            {page === "Terminal" && (
              <Terminal
                key={device + ":" + folder}
                device={device}
                dark={dark}
                folder={folder}
                clearFolder={clearFolder}
              />
            )}
          </Suspense>
        </div>
      </main>
    </>
  );
}
