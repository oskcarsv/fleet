import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyText } from "../lib/clipboard";
import { ask, toast } from "../lib/feedback";

interface Props {
  value: string;
  /** Prints the value itself in the button. */
  show?: boolean;
  label?: string;
}

export function CopyButton({ value, show, label }: Props) {
  const [state, setState] = useState("");
  async function copy() {
    if (!(await copyText(value))) {
      ask("Copy this text", "Done", value);
      return;
    }
    toast("Copied");
    setState("Copied");
    setTimeout(() => setState(""), 1800);
  }
  return (
    <button
      aria-label={state || label || "Copy " + value.slice(0, 30)}
      title={state || "Copy"}
      onClick={copy}
    >
      {show && <span>{value}</span>}
      {label && <span>{label}</span>}
      {state ? <Check /> : <Copy />}
    </button>
  );
}
