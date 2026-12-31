import { lazy } from "react";
import { X } from "lucide-react";
import { Feedback } from "./components/Feedback";
import { LoadBoundary } from "./components/LoadBoundary";
import { DeviceMenu } from "./components/DeviceMenu";
import { Navigation } from "./components/Navigation";
import { OnlyOn } from "./components/OnlyOn";
import { SettingsLink } from "./components/SettingsLink";
import { ThemeButton, useAppearance } from "./components/ThemeButton";
import { Agents } from "./features/agents/Agents";
import { Files } from "./features/files/Files";
import { Overview } from "./features/overview/Overview";
import { Settings } from "./features/settings/Settings";
import { useDarkTheme } from "./hooks/useDarkTheme";
import { useFleet } from "./hooks/useFleet";
import { useRoute } from "./hooks/useRoute";
import { useViewport } from "./hooks/useViewport";
import { deviceNames, isMac, macNames, pickDevice, type MacId } from "./lib/devices";

// These bring noVNC and xterm.js, so they load on first use.
const Workspace = lazy(() => import("./features/workspace/Workspace"));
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

  const buttons = (
    <>
      <SettingsLink current={page === "Settings"} pending={fleet.trust?.pending ?? 0} />
      <ThemeButton {...theme} />
    </>
  );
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
        {buttons}
      </Navigation>
      <main className={session ? "session" : ""}>
        <div className="content">
          <header>
            <h1>{page}</h1>
            {page !== "Settings" && (
              <DeviceMenu devices={fleet.devices} selected={device} choose={openDevice} />
            )}
            {buttons}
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
          <LoadBoundary key={page}>
            {page === "Fleet" && <Overview {...fleet} selected={device} />}
            {page === "Agents" && <Agents {...fleet} selected={device} choose={openDevice} />}
            {page === "Settings" && <Settings changed={fleet.trust} />}
            {page === "Files" && (
              <Files {...fleet} device={mac}>
                {onlyMacs}
              </Files>
            )}
            {page === "Screen" && mac && (
              <Workspace key={mac} device={mac} dark={dark} syncing={!!fleet.clipboard?.macSyncEnabled} />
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
          </LoadBoundary>
        </div>
      </main>
    </>
  );
}
