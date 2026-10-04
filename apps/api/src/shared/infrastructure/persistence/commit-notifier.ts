/**
 * "A transaction committed" signal. The transaction runner emits it after every outermost commit and the
 * event dispatcher listens, so neither depends on the other (no provider cycle) and delivery starts right
 * after the commit instead of at the next poll.
 */
export class CommitNotifier {
  private readonly listeners = new Set<() => void>();

  /** Returns the function that removes the listener. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A failing listener never turns a committed transaction into a failure. */
  notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Listeners only wake workers up; the poll loop is the safety net.
      }
    }
  }
}
