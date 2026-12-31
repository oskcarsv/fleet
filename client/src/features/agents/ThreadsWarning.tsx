interface Props {
  accepted: boolean;
  accept: (accepted: boolean) => void;
}

/** T3 Code runs the threads, so ending any part of it needs a confirmation of its own. */
export function ThreadsWarning({ accepted, accept }: Props) {
  return (
    <>
      <p className="warn">
        This is part of T3 Code. Running threads can stop in the middle of their work, and T3 Code may not
        answer from your other devices until it runs again.
      </p>
      <label>
        <input type="checkbox" checked={accepted} onChange={(e) => accept(e.target.checked)} />
        My T3 Code threads may stop
      </label>
    </>
  );
}
