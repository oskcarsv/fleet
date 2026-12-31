import type { ReactNode } from "react";
import { Modal } from "./Modal";

interface Props {
  title: string;
  /** What the button says. */
  action: string;
  disabled?: boolean;
  close: () => void;
  confirm: () => void;
  children: ReactNode;
}

/** Explains an action and carries it out only after a second tap. */
export function ConfirmDialog({ title, action, disabled, close, confirm, children }: Props) {
  return (
    <Modal title={title} close={close}>
      {children}
      <div className="row">
        <button onClick={close}>Cancel</button>
        <button className="primary" disabled={disabled} onClick={confirm}>
          {action}
        </button>
      </div>
    </Modal>
  );
}
