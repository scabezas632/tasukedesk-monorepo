type Api = (url: string, options: { method: 'POST' }) => Promise<unknown>;

const statusOf = (error: unknown): number | undefined => {
  const record = typeof error === 'object' && error !== null ? (error as { statusCode?: unknown; response?: { status?: unknown } }) : undefined;
  const status = record?.statusCode ?? record?.response?.status;
  return typeof status === 'number' ? status : undefined;
};

/**
 * Asks the BFF to end the session. `done`: it did. `ended`: it was already over (a 401, which sends the user to the login page by itself). `failed`: the network or the server did,
 * the agent is still signed in and has to be told.
 */
export async function signOut(api: Api): Promise<'done' | 'ended' | 'failed'> {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    return 'done';
  } catch (error) {
    return statusOf(error) === 401 ? 'ended' : 'failed';
  }
}

export interface LeavePanelDeps {
  readonly api: Api;
  /** Forgets everything the client holds for the agent (tickets, directory, workspace): see `forgetAgentData`. */
  readonly forgetAgentData: () => void;
  /** Re-reads the session from the server (`useUserSession().fetch`): the client keeps its own copy, which the auth middleware trusts. */
  readonly refreshSession: () => Promise<unknown>;
  readonly navigate: (path: string) => unknown;
  /** Where the user is now: a 401 answered by the BFF already sent them to the login page (the interceptor of `$fetch`), and going there again would navigate twice. */
  readonly currentPath: () => string;
}

/**
 * The sign-out of the shell. When the session is over, by logout or because it had already ended (a 401), the client forgets the tickets it holds, re-reads its session (the server cleared the
 * cookie; the cached copy would still say "logged in" and the auth middleware would send the user straight back) and goes to the login page (unless a 401 already sent it there; a copy that cannot be re-read does not stop it). `stayed`: the sign-out failed and the agent is still
 * signed in.
 */
export async function leavePanel(deps: LeavePanelDeps): Promise<'left' | 'stayed'> {
  if ((await signOut(deps.api)) === 'failed') return 'stayed';
  deps.forgetAgentData();
  try {
    await deps.refreshSession();
  } catch {
    // The server ended the session; what the client cannot re-read is only its own copy, and the login page does not depend on it.
  }
  if (deps.currentPath() !== '/login') await deps.navigate('/login');
  return 'left';
}
