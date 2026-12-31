/** How the Screen section divides its space. */
export type Layout = "screen" | "trackpad" | "terminal";

const names: Record<Layout, string> = {
  screen: "Screen only",
  trackpad: "Trackpad below",
  terminal: "With terminal",
};

/** The trackpad needs a touch screen. */
export const layoutsFor = (touch: boolean): Partial<Record<Layout, string>> =>
  touch ? names : { screen: names.screen, terminal: names.terminal };

/** The stored layout, or the plain one where it is unknown or not possible. */
export const pickLayout = (stored: unknown, touch: boolean): Layout =>
  typeof stored === "string" && Object.hasOwn(layoutsFor(touch), stored) ? (stored as Layout) : "screen";
