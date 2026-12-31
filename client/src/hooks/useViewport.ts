import { useEffect } from "react";

/**
 * The on-screen keyboard covers the page without resizing it on iOS. The
 * styles read the visible area from --top, --height and --bottom, and .typing.
 */
export function useViewport(): void {
  useEffect(() => {
    const root = document.documentElement,
      viewport = window.visualViewport;
    if (!viewport) return; // The styles have a fallback.
    const resize = () => {
      root.classList.toggle("typing", innerHeight - viewport.height > 120);
      root.style.setProperty("--height", viewport.height + "px");
      root.style.setProperty("--top", viewport.offsetTop + "px");
      const below = innerHeight - viewport.offsetTop - viewport.height;
      root.style.setProperty("--bottom", Math.max(0, below) + "px");
    };
    window.addEventListener("resize", resize);
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      window.removeEventListener("resize", resize);
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
    };
  }, []);
}
