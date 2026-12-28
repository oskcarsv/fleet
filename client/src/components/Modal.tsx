import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/** sheet: full width at the bottom edge on small screens. */
export function Modal({
  sheet = false,
  title,
  close,
  children,
}: {
  sheet?: boolean;
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    d.querySelector<HTMLElement>("input, [data-autofocus]")?.focus(); // Otherwise the close button gets it.
    return () => d.close();
  }, []);
  return (
    <dialog className={sheet ? "sheet" : ""} ref={ref} aria-label={title} onCancel={close}>
      <header>
        <h2>{title}</h2>
        <button aria-label="Close" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
