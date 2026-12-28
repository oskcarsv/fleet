/** Callers that arrive while the task runs get its result instead of starting it again. */
export function shareWhilePending<T>(task: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    pending ??= task().finally(() => {
      pending = null;
    });
    return pending;
  };
}
