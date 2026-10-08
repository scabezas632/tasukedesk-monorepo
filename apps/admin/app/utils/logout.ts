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
