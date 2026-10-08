/** What logging out needs from the request, as functions: the order and the failure handling are tested without Nitro. */
export interface LogoutSteps {
  /** The refresh token of the API session held by the sealed cookie, if any. */
  readonly refreshToken: () => Promise<string | undefined>;
  /** The address of the end user for the API's brake. May throw (a malformed `NUXT_TRUSTED_PROXY_HOPS`). */
  readonly clientAddress: () => string | undefined;
  readonly revoke: (refreshToken: string, clientAddress: string | undefined) => Promise<void>;
  /** Clears the sealed cookie and everything the process remembers about the session. */
  readonly end: () => Promise<void>;
}

/**
 * Ends the panel session. Revoking the API session is best effort: whatever fails on the way to it (the address, the session read, the API) is logged by a constant key and never
 * keeps the cookie from being cleared, because a logout that leaves the agent signed in is worse than one that leaves an API session to idle out.
 */
export async function logout(steps: LogoutSteps): Promise<void> {
  try {
    const refreshToken = await steps.refreshToken();
    if (refreshToken !== undefined) await steps.revoke(refreshToken, steps.clientAddress());
  } catch {
    console.warn('logout_revocation_skipped');
  }
  await steps.end();
}
