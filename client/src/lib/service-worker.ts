/** Offline shell. A new version loads at once, unless that would end a session. */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !isSecureContext || !("serviceWorker" in navigator)) return;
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
