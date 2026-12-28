import { useState, useRef, useEffect, useLayoutEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { Modal } from "./common";
export function Segment({
  items,
  value,
  choose,
  label,
}: {
  items: string[];
  value: string;
  choose: (v: string) => void;
  label: string;
}) {
  return (
    <div className="segment" role="group" aria-label={label}>
      <i
        style={{
          width: 100 / items.length + "%",
          transform: "translateX(" + items.indexOf(value) * 100 + "%)",
        }}
      />
      {items.map((item) => (
        <button key={item} aria-pressed={item === value} onClick={() => choose(item)}>
          {item}
        </button>
      ))}
    </div>
  );
}
export function Menu({
  items,
  value,
  choose,
  label,
  children,
  disabled,
}: {
  items: Record<string, string>;
  value?: string;
  choose: (v: string) => void;
  label: string;
  children?: ReactNode;
  disabled?: boolean;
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
            className="menu"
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
                tabIndex={(value === undefined ? i === 0 : key === value) ? 0 : -1}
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
type Request = { title: string; action: string; initial?: string; finish: (v: string | null) => void };
export function ask(title: string, action: string, initial?: string) {
  return new Promise<string | null>((finish) =>
    dispatchEvent(new CustomEvent("fleet-dialog", { detail: { title, action, initial, finish } })),
  );
}
export function toast(text: string) {
  dispatchEvent(new CustomEvent("fleet-toast", { detail: text }));
}
export function Feedback() {
  const [request, setRequest] = useState<Request>(),
    [notice, setNotice] = useState("");
  useEffect(() => {
    let timer: number;
    function show(e: Event) {
      setNotice((e as CustomEvent).detail);
      clearTimeout(timer);
      timer = window.setTimeout(() => setNotice(""), 3200);
    }
    function dialog(e: Event) {
      setRequest((e as CustomEvent).detail);
    }
    addEventListener("fleet-dialog", dialog);
    addEventListener("fleet-toast", show);
    return () => {
      clearTimeout(timer);
      removeEventListener("fleet-dialog", dialog);
      removeEventListener("fleet-toast", show);
    };
  }, []);
  function done(value: string | null) {
    request?.finish(value);
    setRequest(undefined);
  }
  return (
    <>
      {notice && (
        <div role="status" className="toast">
          {notice}
        </div>
      )}
      {request && (
        <Modal title={request.title} close={() => done(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              done(e.currentTarget.querySelector("textarea")?.value ?? "ok");
            }}
          >
            {request.initial !== undefined && (
              <textarea
                aria-label={request.title}
                defaultValue={request.initial}
                onFocus={(e) => e.target.select()}
              />
            )}
            <button type="button" onClick={() => done(null)}>
              Cancel
            </button>
            <button className="primary">{request.action}</button>
          </form>
        </Modal>
      )}
    </>
  );
}
