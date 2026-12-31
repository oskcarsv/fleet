import { useState } from "react";
import type { ApprovedDevice, PendingDevice, TrustMode } from "../../../../shared/types";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Loading } from "../../components/Loading";
import { Segment } from "../../components/Segment";
import { useTrust } from "../../hooks/useTrust";
import { api, message } from "../../lib/api";
import { ask, toast } from "../../lib/feedback";
import { ApproveDialog } from "./ApproveDialog";
import { DeviceRow } from "./DeviceRow";
import { originOf, warningOf } from "./pending";
import "../../styles/settings.css";

const modes: Record<TrustMode, string> = { owner: "My devices", "approved-only": "Approved only" };
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

/** changed: a new object whenever the server reports a change of the lists. */
export function Settings({ changed }: { changed: unknown }) {
  const { trust, error, refresh } = useTrust(changed);
  const [approving, setApproving] = useState<PendingDevice>(),
    [revoking, setRevoking] = useState<ApprovedDevice>(),
    [mode, setMode] = useState<TrustMode>();
  if (!trust) return error ? <p role="alert">{error}</p> : <Loading />;
  const { pending, approved, owned, thisDevice } = trust;

  async function act(path: string, body: object, done: string) {
    try {
      await api("trust/" + path, body);
      toast(done);
    } catch (e) {
      toast(message(e));
    }
    await refresh();
  }
  const you = (id: string) => (id === thisDevice ? "This device" : "");

  return (
    <div className="settings">
      <h2>Devices</h2>
      {pending.length > 0 && (
        <section className="panel compact-list" aria-label="Waiting for approval">
          <h3>Waiting for approval</h3>
          {pending.map((device) => (
            <DeviceRow
              key={device.id}
              device={device}
              details={[
                ...originOf(device),
                "since " + new Date(device.firstSeen).toLocaleTimeString([], { timeStyle: "short" }),
              ]}
              warning={warningOf(device)}
            >
              <button
                aria-label={"Deny " + device.name}
                onClick={async () => {
                  if (await ask(`Deny ${device.name}? It cannot ask again for an hour.`, "Deny"))
                    await act("deny", { id: device.id }, device.name + " was denied");
                }}
              >
                Deny
              </button>
              <button
                className="secondary"
                aria-label={"Approve " + device.name}
                onClick={() => setApproving(device)}
              >
                Approve
              </button>
            </DeviceRow>
          ))}
        </section>
      )}
      <section className="panel">
        <header>
          <h3>Who may use Fleet</h3>
          <Segment
            label="Who may use Fleet"
            items={Object.values(modes)}
            value={modes[trust.mode]}
            choose={(name) => {
              const next = name === modes.owner ? "owner" : "approved-only";
              if (next !== trust.mode) setMode(next);
            }}
          />
        </header>
        <small>
          {trust.mode === "owner"
            ? "Devices that belong to your Tailscale user open Fleet at once. All others need an approval."
            : "Every device needs an approval, also your own."}
        </small>
      </section>
      <section className="panel compact-list" aria-label="Approved">
        <h3>Approved</h3>
        {approved.length === 0 && (
          <p className="none">None. A new device shows a code when it opens Fleet, and appears here.</p>
        )}
        {approved.map((device) => (
          <DeviceRow
            key={device.id}
            device={device}
            details={[
              you(device.id),
              device.os,
              device.login,
              `${date(device.approvedAt)}, on ${device.approvedBy}`,
              !device.active && "for another tailnet, not valid now",
            ]}
          >
            <button aria-label={"Revoke " + device.name} onClick={() => setRevoking(device)}>
              Revoke
            </button>
          </DeviceRow>
        ))}
      </section>
      {owned.length > 0 && (
        <section className="panel compact-list" aria-label="Yours">
          <h3>Yours</h3>
          <small>
            Signed in to Tailscale as the owner of this Mac. To remove one, use the Tailscale console.
          </small>
          {owned.map((device) => (
            <DeviceRow
              key={device.id}
              device={device}
              details={[you(device.id), device.os, device.address, device.online ? "online" : "offline"]}
            />
          ))}
        </section>
      )}
      {approving && (
        <ApproveDialog
          device={approving}
          close={() => {
            setApproving(undefined);
            void refresh();
          }}
        />
      )}
      {revoking && (
        <ConfirmDialog
          title={`Revoke ${revoking.name}?`}
          action="Revoke"
          close={() => setRevoking(undefined)}
          confirm={() => {
            setRevoking(undefined);
            void act("revoke", { id: revoking.id }, revoking.name + " was revoked");
          }}
        >
          <p>
            Its shells, screens and transfers end at once.
            {revoking.id === thisDevice && " This is the device in your hands."}
            {trust.mode === "owner" &&
              owned.some(({ id }) => id === revoking.id) &&
              " It stays trusted as one of your own devices."}
          </p>
        </ConfirmDialog>
      )}
      {mode && (
        <ConfirmDialog
          title={mode === "owner" ? "Trust all your devices?" : "Approve every device?"}
          action={mode === "owner" ? "Trust my devices" : "Require approval"}
          close={() => setMode(undefined)}
          confirm={() => {
            setMode(undefined);
            void act("mode", { mode }, "Saved");
          }}
        >
          <p>
            {mode === "owner"
              ? "Every device of your Tailscale user can open Fleet, and with it a shell on this Mac."
              : "This device stays approved. All others are disconnected now and ask for approval when they open Fleet. The host itself always has access."}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
