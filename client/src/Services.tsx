import { useEffect, useState } from "react";
import type { LocalService } from "../../shared/types";
import { api, CopyButton, Loading } from "./common";

// Share an in-flight read across rapid tab changes and StrictMode remounts.
let pending: Promise<LocalService[]> | undefined;
export function Services({ host }: { host?: string }) {
  const [services, setServices] = useState<LocalService[]>(),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    async function refresh() {
      if (document.hidden) return;
      try {
        pending ??= api<LocalService[]>("services").finally(() => {
          pending = undefined;
        });
        const data = await pending;
        if (active) {
          setServices(data);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      }
    }
    refresh();
    const timer = setInterval(refresh, 20000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return (
    <>
      <h2>Services</h2>
      {failed && (
        <small role="status">Couldn’t refresh services.{services && " Showing the last update."}</small>
      )}
      {!services ? (
        !failed && <Loading />
      ) : services.length === 0 ? (
        <small>No services found.</small>
      ) : (
        <section className="panel compact-list">
          {services.map((service) => {
            const address = service.url || service.localUrl;
            return (
              <div className="compact-row" key={service.id}>
                <div className="grow">
                  <strong className="ellipsis">{service.name}</strong>
                  <small className="ellipsis">
                    {service.process ?? "Not running"}
                    {service.port !== null && " · :" + service.port}
                  </small>
                </div>
                {service.url ? (
                  <a href={service.url} target="_blank" rel="noopener noreferrer" className="button">
                    Open ↗
                  </a>
                ) : (
                  <small>{host || "This Mac"} only</small>
                )}
                {address && <CopyButton value={address} />}
              </div>
            );
          })}
        </section>
      )}
    </>
  );
}
