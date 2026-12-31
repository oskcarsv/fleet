import { useState } from "react";
import type {
  ActionResponse,
  AgentStopRequest,
  CodingAgentSession,
  T3Thread,
} from "../../../../shared/types";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useMounted } from "../../hooks/useMounted";
import { api, message } from "../../lib/api";
import { toast } from "../../lib/feedback";
import { ThreadsWarning } from "./ThreadsWarning";

interface Props {
  agent: CodingAgentSession;
  /** It ended since the question came up. */
  gone: boolean;
  /** The T3 Code thread that runs in it. */
  thread?: T3Thread;
  close: () => void;
}

/** Asks a process to stop. Only when it does not, a second question offers to end it by force. */
export function StopDialog({ agent, gone, thread, close }: Props) {
  const [force, setForce] = useState(false),
    [busy, setBusy] = useState(false),
    [warned, setWarned] = useState(false),
    [failure, setFailure] = useState("");
  const mounted = useMounted();
  const isT3 = agent.provider === "t3";

  async function stop() {
    setBusy(true);
    setFailure("");
    try {
      const request: AgentStopRequest = {
        id: agent.id,
        force,
        confirm: true,
        ...(warned && { stopThreads: true }),
      };
      const { running } = await api<ActionResponse>("agents/stop", request);
      if (!running) {
        toast(agent.name + " has stopped");
        if (mounted.current) close();
        return;
      }
      if (!mounted.current) toast(agent.name + " still runs");
      if (force) setFailure("It still runs. macOS may need a moment to end it.");
      setForce(true);
      setWarned(false);
    } catch (e) {
      if (!mounted.current) toast(message(e));
      setFailure(message(e));
    }
    setBusy(false);
  }
  return (
    <ConfirmDialog
      // A new dialog, so that a double tap cannot confirm both.
      key={String(force)}
      title={(force ? "Force kill " : "Stop ") + agent.name + "?"}
      action={busy ? "Stopping" : force ? "Force kill" : "Stop process"}
      disabled={busy || gone || (isT3 && !warned)}
      close={close}
      confirm={() => void stop()}
    >
      <p>
        {force
          ? "It was asked to stop and still runs. Force kill ends it at once, and unsaved work is lost."
          : "The process is asked to stop, so it can still save its work."}
      </p>
      <p>
        <small>
          PID {agent.pid}
          {agent.project && " · " + agent.project}
        </small>
      </p>
      {thread && <p className="warn">The T3 Code thread “{thread.title}” runs in it. Its turn ends too.</p>}
      {isT3 && <ThreadsWarning accepted={warned} accept={setWarned} />}
      {gone && !busy && (
        <p className="warn" role="status">
          This process has already ended.
        </p>
      )}
      {failure && (
        <p className="warn" role="alert">
          {failure}
        </p>
      )}
    </ConfirmDialog>
  );
}
