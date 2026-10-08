/**
 * Calls `clear` when the agent the client is showing data for stops being the same one: another agent shows up, or none (the session ended). The first agent seen after a load clears
 * nothing, and neither does the same agent again. The data of one agent (tickets, the directory of their products, who they are) must not be there for the next one in the same window.
 */
export function trackAgent(clear: () => void) {
  let current: string | undefined;
  return {
    seen(agentId: string | undefined): void {
      if (current !== undefined && agentId !== current) clear();
      current = agentId;
    },
  };
}
