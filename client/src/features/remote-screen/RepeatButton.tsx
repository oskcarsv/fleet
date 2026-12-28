import { useEffect, useRef } from "react";

/** Repeats while held, like a key on a keyboard. */
export function RepeatButton({ label, send }: { label: string; send: () => void }) {
  const timer = useRef(0),
    repeating = useRef(false);
  function stop() {
    clearTimeout(timer.current);
  }
  useEffect(() => {
    window.addEventListener("blur", stop);
    return () => {
      stop();
      window.removeEventListener("blur", stop);
    };
  }, []);
  return (
    <button
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        stop();
        repeating.current = false;
        function repeat() {
          repeating.current = true;
          send();
          timer.current = window.setTimeout(repeat, 80);
        }
        timer.current = window.setTimeout(repeat, 420);
      }}
      onPointerUp={stop}
      onLostPointerCapture={stop}
      onPointerCancel={stop}
      onClick={(e) => {
        if (!e.detail || !repeating.current) send();
      }}
    >
      {label}
    </button>
  );
}
