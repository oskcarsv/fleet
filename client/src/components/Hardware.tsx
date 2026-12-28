import type { FleetDevice } from "../../../shared/types";

/** Flat neutral drawings. The tones are theme variables, so aluminium stays calm on dark. */
export function Hardware({ device }: { device: Pick<FleetDevice, "id" | "online"> }) {
  return (
    <svg className={"hardware" + (device.online ? " lit" : "")} viewBox="0 0 160 108" aria-hidden="true">
      {device.id === "mac-mini" ? <MacMini /> : null}
      {device.id === "macbook-air" ? <MacBookAir /> : null}
      {device.id === "ipad-air" ? <IPadAir /> : null}
      {device.id === "iphone" ? <IPhone /> : null}
    </svg>
  );
}

function MacMini() {
  return (
    <>
      <path className="hw-glass" d="M36 84h88v3a4 4 0 0 1-4 4H40a4 4 0 0 1-4-4z" />
      {/* Top face, seen from slightly above. */}
      <path
        className="hw-light"
        d="M45 20h70c7 0 11 2 14 7l12 19c2 3 3 5 3 8H16c0-3 1-5 3-8l12-19c3-5 7-7 14-7z"
      />
      <path
        className="hw-metal"
        d="M16 50c2 5 7 7 14 7h100c7 0 12-2 14-7v25a11 11 0 0 1-11 11H27a11 11 0 0 1-11-11z"
      />
      <rect className="hw-glass" x="36" y="70" width="11" height="4" rx="2" />
      <rect className="hw-glass" x="54" y="70" width="11" height="4" rx="2" />
      <circle className="hw-led" cx="112" cy="72" r="1.5" />
      <circle className="hw-glass" cx="124" cy="72" r="2.6" />
    </>
  );
}

function MacBookAir() {
  return (
    <>
      <path className="hw-metal" d="M23 13a7 7 0 0 1 7-7h100a7 7 0 0 1 7 7v78H23z" />
      <path className="hw-glass" d="M24.5 13.5a6 6 0 0 1 6-6h99a6 6 0 0 1 6 6V91h-111z" />
      <path
        className="hw-screen"
        d="M28 14.5a3.5 3.5 0 0 1 3.5-3.5H71v2.5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V11h39.5a3.5 3.5 0 0 1 3.5 3.5V86H28z"
      />
      <path className="hw-light" d="M8 91h144v2.5c0 3-5 5.5-12 5.5H20c-7 0-12-2.5-12-5.5z" />
      <path className="hw-metal" d="M67 91h26c0 2-1.5 3-3.5 3h-19c-2 0-3.5-1-3.5-3z" />
    </>
  );
}

function IPadAir() {
  return (
    <>
      <rect className="hw-metal" x="19" y="10" width="122" height="88" rx="9" />
      <rect className="hw-glass" x="20.5" y="11.5" width="119" height="85" rx="7.5" />
      <rect className="hw-screen" x="25" y="16" width="110" height="76" rx="3.5" />
      <rect className="hw-mark" x="65" y="88" width="30" height="1.5" rx=".75" />
    </>
  );
}

function IPhone() {
  return (
    <>
      <rect className="hw-metal" x="55" y="2" width="50" height="104" rx="12" />
      <rect className="hw-glass" x="56.5" y="3.5" width="47" height="101" rx="10.5" />
      <rect className="hw-screen" x="58.5" y="5.5" width="43" height="97" rx="8.5" />
      <rect className="hw-glass" x="73" y="9" width="14" height="4.2" rx="2.1" />
      <rect className="hw-mark" x="72" y="98.5" width="16" height="1.4" rx=".7" />
    </>
  );
}
