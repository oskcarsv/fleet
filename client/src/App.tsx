import { Suspense, lazy } from "react";
import { X } from "lucide-react";
import { Feedback } from "./components/Feedback";
import { Loading } from "./components/Loading";
import { DeviceMenu } from "./components/DeviceMenu";
import { Navigation } from "./components/Navigation";
import { OnlyOn } from "./components/OnlyOn";
import { ThemeButton, useAppearance } from "./components/ThemeButton";
import { Agents } from "./features/agents/Agents";
import { Files } from "./features/files/Files";
import { Overview } from "./features/overview/Overview";
import { useDarkTheme } from "./hooks/useDarkTheme";
import { useFleet } from "./hooks/useFleet";
import { useRoute } from "./hooks/useRoute";
import { useViewport } from "./hooks/useViewport";
import { deviceNames, isMac, macNames, pickDevice, type MacId } from "./lib/devices";

// These bring noVNC and xterm.js, so they load on first use.
const RemoteScreen = lazy(() => import("./features/remote-screen/RemoteScreen"));
const Terminal = lazy(() => import("./features/terminal/Terminal"));

export function App() {
  const fleet = useFleet();
  const { page, folder, chosen, clearFolder, openDevice } = useRoute();
  const device = pickDevice(chosen, fleet.devices);
  const mac = isMac(device) ? device : undefined;
  const host = fleet.devices?.find((d) => d.isHost);
  const dark = useDarkTheme();
  const theme = useAppearance();
  useViewport();

  const themeButton = <ThemeButton {...theme} />;
  const session = page === "Screen" || page === "Terminal";
  const onlyMacs = (
    <OnlyOn devices={Object.keys(macNames) as MacId[]} choose={openDevice}>
      Fleet can open the {page.toLowerCase()} of the Macs only, not of {deviceNames[device]}.
    </OnlyOn>
  );
  return (
    <>
      <Feedback />
      <Navigation current={page} status={fleet.status} host={host}>
        {themeButton}
      </Navigation>
      <main className={session ? "session" : ""}>
        <div className="content">
          <header>
            <h1>{page}</h1>
            <DeviceMenu devices={fleet.devices} selected={device} choose={openDevice} />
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
            {page === "Fleet" && <Overview {...fleet} selected={device} />}
            {page === "Agents" && <Agents {...fleet} selected={device} choose={openDevice} />}
            {page === "Files" && (
              <Files {...fleet} device={mac}>
                {onlyMacs}
              </Files>
            )}
            {page === "Screen" && mac && (
              <RemoteScreen key={mac} device={mac} syncing={!!fleet.clipboard?.macSyncEnabled} />
            )}
            {page === "Terminal" && mac && (
              <Terminal
                key={mac + ":" + folder}
                device={mac}
                dark={dark}
                folder={folder}
                clearFolder={clearFolder}
              />
            )}
            {session && !mac && onlyMacs}
          </Suspense>
        </div>
      </main>
    </>
  );
}
