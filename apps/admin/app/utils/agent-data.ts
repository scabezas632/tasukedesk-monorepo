/**
 * Calls `clear` when the agent the client is showing data for stops being the same one: another agent shows up, or none (the session ended). The first agent seen after a load clears
 * nothing, and neither does the same agent again. The data of one agent (tickets, the directory of their products, who they are) must not be there for the next one in the same window.
 *
 * Who the agent is, is itself keyed data, so clearing it when ANOTHER agent shows up wipes that agent's own identity too: `reload` reads it again (and the rest), and the identity read as
 * empty that follows the clear is its echo, not the end of a session, so it does not clear a second time. When the session ends there is nobody to read, and `reload` is not called.
 */
export function trackAgent(clear: () => void, reload: () => void = () => undefined) {
  let current: string | undefined;
  let echo = false;
  return {
    seen(agentId: string | undefined): void {
      if (agentId === undefined && echo) {
        echo = false;
        current = undefined;
        return;
      }
      echo = false;
      if (current !== undefined && agentId !== current) {
        clear();
        if (agentId !== undefined) {
          echo = true;
          reload();
        }
      }
      current = agentId;
    },
  };
}
