import { useState } from "react";
import type { T3MessageRequest, T3Thread } from "../../../../shared/types";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useMounted } from "../../hooks/useMounted";
import { api, message } from "../../lib/api";
import { toast } from "../../lib/feedback";

const effects: Record<T3Thread["status"], string> = {
  running: "The thread is busy. It gets this as its next turn, and nothing is interrupted.",
  waiting: "The thread needs you. If it asked one question, this is the answer. Answer several in T3 Code.",
  failed: "This starts a new turn.",
  idle: "This starts a new turn.",
};

/** Writes to a T3 Code thread. The text stays here when sending fails. */
export function MessageDialog({ thread, close }: { thread: T3Thread; close: () => void }) {
  const [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState("");
  const mounted = useMounted();
  async function send() {
    setBusy(true);
    setFailure("");
    try {
      const request: T3MessageRequest = { threadId: thread.id, text, confirm: true };
      await api("t3/message", request);
      toast("Message sent");
      if (mounted.current) close();
    } catch (e) {
      if (!mounted.current) toast(message(e));
      setFailure(message(e));
      setBusy(false);
    }
  }
  return (
    <ConfirmDialog
      title="Message to thread"
      action={busy ? "Sending" : "Send message"}
      disabled={busy || !text.trim()}
      close={close}
      confirm={() => void send()}
    >
      <p>
        <strong>{thread.title}</strong>
        <small>{effects[thread.status]}</small>
      </p>
      <textarea
        data-autofocus
        aria-label="Message"
        maxLength={20000}
        value={text}
        readOnly={busy}
        onChange={(e) => setText(e.target.value)}
      />
      {failure && (
        <p className="warn" role="alert">
          {failure}
        </p>
      )}
    </ConfirmDialog>
  );
}
