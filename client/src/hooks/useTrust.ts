import { useEffect, useState } from "react";
import type { TrustState } from "../../../shared/types";
import { api, message } from "../lib/api";
import { useMounted } from "./useMounted";

/** The devices that may use Fleet. Reads them again whenever `changed` is a new object. */
export function useTrust(changed: unknown) {
  const [trust, setTrust] = useState<TrustState>(),
    [error, setError] = useState("");
  const mounted = useMounted();
  async function refresh() {
    try {
      const next = await api<TrustState>("trust");
      if (!mounted.current) return;
      setTrust(next);
      setError("");
    } catch (e) {
      if (mounted.current) setError(message(e));
    }
  }
  useEffect(() => void refresh(), [changed]);
  return { trust, error, refresh };
}
