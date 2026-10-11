let inFlight: Promise<unknown> | undefined;

/**
 * Sends the user to the login page, once: the navigation that is already on its way is the one every other ask joins. A page whose requests end with a 401 together, and a logout whose
 * own 401 started the navigation before the logout looked at where it was, would otherwise navigate twice. A later ask, after the navigation ended (or failed), navigates again.
 */
export function redirectToLogin(navigate: (path: string) => unknown, path = '/login'): Promise<unknown> {
  inFlight ??= Promise.resolve(navigate(path)).finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}
