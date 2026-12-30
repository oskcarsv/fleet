import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

/** With a value it is a choice, without one a list of actions. */
export function Menu({
  items,
  value,
  choose,
  label,
  children,
  disabled,
  className,
}: {
  items: Record<string, ReactNode>;
  value?: string;
  choose: (v: string) => void;
  label: string;
  children?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) return;
    const node = panel.current!,
      anchor = trigger.current!;
    function place() {
      const rect = anchor.getBoundingClientRect(),
        vp = visualViewport,
        top = vp?.offsetTop || 0,
        bottom = top + (vp?.height || innerHeight);
      node.style.maxHeight = Math.max(60, Math.max(bottom - rect.bottom, rect.top - top) - 16) + "px";
      node.style.left =
        Math.max(8, Math.min(innerWidth - node.offsetWidth - 8, rect.right - node.offsetWidth)) + "px";
      node.style.top =
        (rect.bottom + node.offsetHeight + 8 <= bottom
          ? rect.bottom + 4
          : Math.max(top + 4, rect.top - node.offsetHeight - 4)) + "px";
    }
    place();
    node
      .querySelector<HTMLButtonElement>('button[aria-checked=true],button[tabindex="0"]')
      ?.focus({ preventScroll: true });
    function outside(e: PointerEvent) {
      if (!node.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
    }
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);
  return (
    <>
      <button
        ref={trigger}
        className={className}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {children ?? items[value ?? ""]}
        <ChevronDown />
      </button>
      {open &&
        createPortal(
          <div
            role="menu"
            aria-label={label}
            ref={panel}
            className={"menu " + (className ?? "")}
            onKeyDown={(e) => {
              const buttons = Array.from(panel.current!.querySelectorAll("button"));
              if (e.key === "Escape" || e.key === "Tab") {
                close();
                return;
              }
              if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
                e.preventDefault();
                buttons[
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? buttons.length - 1
                      : (buttons.indexOf(document.activeElement as HTMLButtonElement) +
                          (e.key === "ArrowDown" ? 1 : -1) +
                          buttons.length) %
                        buttons.length
                ].focus();
              }
            }}
          >
            {Object.entries(items).map(([key, name], i) => (
              <button
                key={key}
                role={value === undefined ? "menuitem" : "menuitemradio"}
                aria-checked={value === undefined ? undefined : key === value}
                tabIndex={(value === undefined || !(value in items) ? i === 0 : key === value) ? 0 : -1}
                onClick={() => {
                  close();
                  choose(key);
                }}
              >
                {name}
                {key === value && <Check />}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
