/**
 * Lets any module show a question or a short notice without knowing where it
 * is drawn. The Feedback component listens for both events.
 */
export interface Question {
  title: string;
  action: string;
  /** Shows a text field with this content. */
  initial?: string;
  finish: (value: string | null) => void;
}

export const DIALOG_EVENT = "fleet-dialog";
export const TOAST_EVENT = "fleet-toast";

/** Resolves with the text or "ok", and with null when the user cancels. */
export function ask(title: string, action: string, initial?: string): Promise<string | null> {
  return new Promise((finish) =>
    dispatchEvent(new CustomEvent<Question>(DIALOG_EVENT, { detail: { title, action, initial, finish } })),
  );
}

export function toast(text: string): void {
  dispatchEvent(new CustomEvent<string>(TOAST_EVENT, { detail: text }));
}
