const ECHO_WINDOW_MS = 5_000;

/**
 * Calls `clear` when the agent the client is showing data for stops being the same one: another agent shows up, or none (the session ended). The first agent seen after a load clears
 * nothing, and neither does the same agent again. The data of one agent (tickets, the directory of their products, who they are) must not be there for the next one in the same window.
 *
 * Who the agent is, is itself keyed data, so clearing it when ANOTHER agent shows up wipes that agent's own identity too: `reload` reads it again (and the rest). The identity read as
 * empty that this clear may cause is an ECHO, not the end of a session, and is taken once. The window in which it can arrive is short and always closes: when the echo is taken, when the
 * read ends (however it ended), when any agent is seen, or after `windowMs`, so a read that never settles cannot keep it open and swallow a real end of session later. When the session
 * ends there is nobody to read, and `reload` is not called.
 */
export function trackAgent(clear: () => void, reload: () => void | Promise<unknown> = () => undefined, windowMs: number = ECHO_WINDOW_MS) {
  let current: string | undefined;
  let echoExpected = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let epoch = 0;

  const closeWindow = (): void => {
    echoExpected = false;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  return {
    seen(agentId: string | undefined): void {
      if (agentId === undefined && echoExpected) {
        closeWindow(); // taken: one echo, the next empty identity is a real end
        current = undefined;
        return;
      }
      if (agentId !== undefined) closeWindow();
      if (current !== undefined && agentId !== current) {
        clear();
        if (agentId !== undefined) {
          echoExpected = true;
          const mine = ++epoch;
          timer = setTimeout(closeWindow, windowMs);
          let reading: Promise<unknown>;
          try {
            reading = Promise.resolve(reload()); // started now: the echo of the clear can arrive before it ends
          } catch (failure) {
            reading = Promise.reject(failure instanceof Error ? failure : new Error('the read of the new agent failed'));
          }
          const done = (): void => {
            if (mine === epoch) closeWindow();
          };
          void reading.then(done, done);
        }
      }
      current = agentId;
    },
  };
}
