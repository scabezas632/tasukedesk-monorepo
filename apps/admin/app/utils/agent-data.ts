/**
 * Calls `clear` when the agent the client is showing data for stops being the same one: another agent shows up, or none (the session ended). The first agent seen after a load clears
 * nothing, and neither does the same agent again. The data of one agent (tickets, the directory of their products, who they are) must not be there for the next one in the same window.
 *
 * Who the agent is, is itself keyed data, so clearing it when ANOTHER agent shows up wipes that agent's own identity too: `reload` reads it again (and the rest). While it does, an
 * identity read as empty is the echo of that clear, not the end of a session, so it does not clear a second time. The echo is tied to that read: it is over when the read is, however it
 * ended, so a clear that never passed the identity through "empty" cannot leave a flag behind that would swallow a real end of session later. When the session ends there is nobody to
 * read, and `reload` is not called.
 */
export function trackAgent(clear: () => void, reload: () => void | Promise<unknown> = () => undefined) {
  let current: string | undefined;
  let rereading = 0;
  return {
    seen(agentId: string | undefined): void {
      if (agentId === undefined && rereading > 0) {
        current = undefined;
        return;
      }
      if (current !== undefined && agentId !== current) {
        clear();
        if (agentId !== undefined) {
          rereading += 1;
          const done = (): void => void (rereading -= 1);
          let reading: Promise<unknown>;
          try {
            reading = Promise.resolve(reload()); // started now: the echo of the clear can arrive before it ends
          } catch (failure) {
            reading = Promise.reject(failure instanceof Error ? failure : new Error('the read of the new agent failed'));
          }
          void reading.then(done, done);
        }
      }
      current = agentId;
    },
  };
}
