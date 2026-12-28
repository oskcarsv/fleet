import { useState } from "react";
import { Moon, Sun } from "lucide-react";

type Appearance = "system" | "dark" | "light";
const following: Record<Appearance, Appearance> = { system: "dark", dark: "light", light: "system" };
const names: Record<Appearance, string> = { system: "Auto", dark: "Dark", light: "Light" };

/** Automatic appearance: a disc, half filled. */
function Auto() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" />
    </svg>
  );
}
const icons = { system: Auto, dark: Moon, light: Sun };

/** The page draws it twice, in the sidebar and in the header, so the state comes from outside. */
export function ThemeButton({
  appearance,
  change,
}: {
  appearance: Appearance;
  change: (to: Appearance) => void;
}) {
  const next = following[appearance];
  const Icon = icons[appearance];
  const label = "Theme: " + names[appearance] + ". Switch to " + names[next];
  return (
    <button className="theme" title={label} aria-label={label} onClick={() => change(next)}>
      <Icon />
    </button>
  );
}

/** public/theme.js applies the stored choice before the first paint and after every change. */
export function useAppearance() {
  const [appearance, setAppearance] = useState<Appearance>(() => {
    const stored = document.documentElement.dataset.mode;
    return stored === "dark" || stored === "light" ? stored : "system";
  });
  function change(to: Appearance) {
    setAppearance(to);
    localStorage.fleetTheme = to;
    dispatchEvent(new Event("fleet-theme"));
  }
  return { appearance, change };
}
