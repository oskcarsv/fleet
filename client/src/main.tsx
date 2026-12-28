import { Menu, Feedback } from "./ui";
import { Agents } from "./Agents";
import { createRoot } from "react-dom/client";
import { Suspense, lazy, useEffect, useState } from "react";
import { Sun, Moon, LayoutGrid, Monitor, SquareTerminal, Folder, Bot, X } from "lucide-react";
import { useFleet, Loading } from "./common";
import { Overview } from "./Overview";
import Files from "./Files";
import "./style.css";
/** Automatic appearance: a disc, half filled. */
function Auto() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" />
    </svg>
  );
}
const Screen = lazy(() => import("./Screen")),
  Terminal = lazy(() => import("./Terminal"));
const tabs = {
  Fleet: LayoutGrid,
  Screen: Monitor,
  Terminal: SquareTerminal,
  Files: Folder,
  Agents: Bot,
};
function decodeFolder(segment?: string) {
  if (!segment) return;
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}
function App() {
  const f = useFleet();
  const [appearance, setAppearance] = useState(document.documentElement.dataset.mode || "system");
  const next = appearance === "system" ? "dark" : appearance === "dark" ? "light" : "system";
  const ModeIcon = appearance === "system" ? Auto : appearance === "dark" ? Moon : Sun;
  const modeName = (mode: string) => (mode === "system" ? "Auto" : mode === "dark" ? "Dark" : "Light");
  const label = "Theme: " + modeName(appearance) + ". Switch to " + modeName(next);
  const themeButton = (
    <button
      className="theme"
      title={label}
      aria-label={label}
      onClick={() => {
        setAppearance(next);
        localStorage.fleetTheme = next;
        dispatchEvent(new Event("fleet-theme"));
      }}
    >
      <ModeIcon />
    </button>
  );
  const [hash, setHash] = useState(location.hash),
    [theme, setTheme] = useState(document.documentElement.dataset.theme);
  const [page, id, segment] = hash.slice(1).split("/");
  const current = Object.keys(tabs).find((t) => t.toLowerCase() === page) || "Fleet";
  const device = id === "macbook-air" ? "macbook-air" : "mac-mini";
  const folder = current === "Terminal" ? decodeFolder(segment) : undefined;
  function clearFolder(nextDevice: string = device) {
    const next = "#terminal/" + nextDevice;
    history.replaceState(history.state, "", next);
    setHash(next);
  }
  const target = { device, dark: theme === "dark" } as const;
  const host = f.devices?.find((d) => d.isHost);
  useEffect(() => {
    const root = document.documentElement,
      v = window.visualViewport;
    function resize() {
      root.classList.toggle("typing", !!v && innerHeight - v.height > 120);
      root.style.setProperty("--height", v?.height + "px");
      root.style.setProperty("--top", v?.offsetTop + "px");
    }
    function route() {
      setHash(location.hash);
      document.querySelector("main")?.scrollTo(0, 0);
    }
    const observer = new MutationObserver(() => setTheme(root.dataset.theme));
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    window.addEventListener("resize", resize);
    window.addEventListener("hashchange", route);
    resize();
    v?.addEventListener("resize", resize);
    v?.addEventListener("scroll", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("hashchange", route);
      v?.removeEventListener("resize", resize);
      v?.removeEventListener("scroll", resize);
    };
  }, []);
  return (
    <>
      <Feedback />
      <nav>
        <strong>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path fill="currentColor" d="M1 1h14v3H1zM1 6h3v9H1zM6 6h7v3H6zM6 11h3v3H6z" />
          </svg>
          Fleet
        </strong>
        {Object.entries(tabs).map(([name, Icon]) => (
          <a
            key={name}
            href={"#" + name.toLowerCase()}
            aria-current={current === name ? "page" : undefined}
          >
            <Icon />
            {name}
          </a>
        ))}
        <footer>
          <div>
            <span className={f.status === "Live" && host?.online ? "good" : ""}>
              {host?.name || "Host"}{" "}
              {f.status === "Live" && host ? (host.online ? "online" : "offline") : ""}
            </span>
            <small>{f.status}</small>
          </div>
          {themeButton}
        </footer>
      </nav>
      <main className={current === "Screen" || current === "Terminal" ? "session" : ""}>
        <div className="content">
          <header>
            <h1>{current}</h1>
            {["Terminal", "Files", "Screen"].includes(current) && (
              <Menu
                label="Device"
                value={device}
                items={{ "mac-mini": "Mac mini", "macbook-air": "MacBook Air" }}
                choose={(v) =>
                  folder ? clearFolder(v) : (location.hash = current.toLowerCase() + "/" + v)
                }
              />
            )}
            {current === "Agents" && f.t3?.url && (
              <a className="button" target="_blank" rel="noopener noreferrer" href={f.t3.url}>
                Open T3 Code ↗
              </a>
            )}
            {themeButton}
          </header>
          {f.status !== "Live" && <small role="status">{f.status}</small>}
          {f.notice && (
            <header role="alert">
              {f.notice}
              <button aria-label="Dismiss" onClick={() => f.setNotice("")}>
                <X />
              </button>
            </header>
          )}
          <Suspense fallback={<Loading />}>
            {current === "Fleet" ? (
              <Overview {...f} />
            ) : current === "Agents" ? (
              <Agents {...f} />
            ) : current === "Files" ? (
              <Files {...f} device={device} />
            ) : current === "Screen" ? (
              <Screen key={device} {...target} />
            ) : (
              <Terminal
                key={device + ":" + folder}
                {...target}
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
createRoot(document.getElementById("root")!).render(<App />);
if (import.meta.env.PROD && isSecureContext && "serviceWorker" in navigator) {
  let controlled = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (controlled) {
      // Reloading would end a running shell or screen, so wait until the user leaves it.
      if (/^#(terminal|screen)\b/.test(location.hash))
        window.addEventListener("hashchange", () => location.reload(), { once: true });
      else location.reload();
    }
    controlled = true;
  });
  navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(console.error);
}
