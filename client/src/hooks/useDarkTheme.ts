import { useEffect, useState } from "react";

/** The theme in effect, for drawings that cannot use the CSS variables. */
export function useDarkTheme(): boolean {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme);
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setTheme(root.dataset.theme));
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return theme === "dark";
}
