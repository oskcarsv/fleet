import { useState } from "react";
import type { ClipboardItem } from "../../../../shared/types";
import { CopyButton } from "../../components/CopyButton";
import { Loading } from "../../components/Loading";
import type { Fleet } from "../../hooks/useFleet";
import { toast } from "../../lib/feedback";
import { byteSize } from "../../lib/text";

/** The same rule as on the server. */
const MAX_BYTES = 1024 * 1024;

interface Props extends Pick<Fleet, "clipboard" | "send"> {
  live: boolean;
}

export function SharedClipboard({ clipboard, send, live }: Props) {
  const [text, setText] = useState("");
  if (!clipboard) return <Loading />;
  return (
    <section className="panel">
      <h2>Shared Clipboard</h2>
      <fieldset disabled={!live}>
        <textarea
          aria-label="Shared text"
          placeholder="Text, link or snippet"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="row">
          <button
            className="secondary"
            disabled={!text}
            onClick={() => {
              if (byteSize(text) > MAX_BYTES) toast("Clipboard text is over 1 MB");
              else if (send({ type: "clipboard:set", text })) setText("");
            }}
          >
            Send
          </button>
          <button disabled={!clipboard.items.length} onClick={() => send({ type: "clipboard:clear" })}>
            Clear history
          </button>
        </div>
        <label>
          <input
            type="checkbox"
            checked={clipboard.macSyncEnabled}
            onChange={(e) => send({ type: "clipboard:sync", enabled: e.target.checked })}
          />{" "}
          Sync with Mac pasteboard
        </label>
        <small>While enabled, anything copied on the host Mac, including passwords, is shared.</small>
      </fieldset>
      {clipboard.items.map((item) => (
        <Item key={item.id} item={item} />
      ))}
    </section>
  );
}

function Item({ item }: { item: ClipboardItem }) {
  return (
    <div className="item">
      <header>
        <small>
          {item.sourceDevice} · {new Date(item.updatedAt).toLocaleString()}
        </small>
        <CopyButton value={item.text} />
      </header>
      {/^https?:\/\/[^\s]+$/i.test(item.text) ? (
        <a href={item.text} target="_blank" rel="noopener noreferrer">
          {item.text}
        </a>
      ) : (
        <pre>{item.text}</pre>
      )}
    </div>
  );
}
