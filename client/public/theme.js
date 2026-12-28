const systemDark = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  let mode = "system";
  try {
    mode = localStorage.fleetTheme || mode;
  } catch {}
  const dark = mode === "dark" || (mode === "system" && systemDark.matches);
  document.documentElement.dataset.mode = mode;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#09090b" : "#f5f5f7";
}
systemDark.addEventListener("change", applyTheme);
window.addEventListener("fleet-theme", applyTheme);
applyTheme();
