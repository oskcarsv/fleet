import type { LocalService } from "../../../../shared/types";
import { CopyButton } from "../../components/CopyButton";
import { Loading } from "../../components/Loading";
import { useServices } from "../../hooks/useServices";

/** Fleet only sees what runs on its own host. */
export function Services({ host, selected }: { host?: string; selected: boolean }) {
  return (
    <>
      <h2>Services</h2>
      {selected ? <ServiceList host={host} /> : <small>Fleet lists services on {host} only.</small>}
    </>
  );
}

function ServiceList({ host }: { host?: string }) {
  const { services, failed } = useServices();
  return (
    <>
      {failed && (
        <small role="status">Couldn’t refresh services.{services && " Showing the last update."}</small>
      )}
      {!services && !failed && <Loading />}
      {services?.length === 0 && <small>No services found.</small>}
      {!!services?.length && (
        <section className="panel compact-list">
          {services.map((service) => (
            <ServiceRow key={service.id} service={service} host={host} />
          ))}
        </section>
      )}
    </>
  );
}

function ServiceRow({ service, host }: { service: LocalService; host?: string }) {
  const address = service.url || service.localUrl;
  return (
    <div className="compact-row">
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
}
