/**
 * What the host page gives the widget to authenticate its customer (ADR-0023): a function that returns a JWT signed by the
 * product for the audience `tasuke-contact`. `forceRefresh` is true when the widget needs a NEW token: the one it holds is about
 * to expire or the API refused it. The host usually asks its own backend for a token; it should not hand back a cached one then.
 */
export type GetToken = (request: { readonly forceRefresh: boolean }) => string | Promise<string>;

/** Ask for a new token this long before the current one expires, so a request never leaves with a token that dies on the way. */
const EXPIRY_MARGIN_MS = 30_000;

/** The `exp` claim of a JWT in milliseconds, read without verifying anything (the API verifies). `undefined` when it cannot be read. */
function expiryOf(token: string): number | undefined {
  const payload = token.split('.')[1];
  if (payload === undefined) return undefined;
  try {
    const claims: unknown = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    const exp = typeof claims === 'object' && claims !== null ? (claims as Record<string, unknown>)['exp'] : undefined;
    return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Holds the customer's token for one host configuration: asks the host once, reuses the token while it is valid, asks again
 * shortly before it expires or after the API refused it. Concurrent calls share one request to the host.
 */
export class TokenSource {
  private token: string | undefined;
  private expiresAt: number | undefined;
  private pending: Promise<string> | undefined;
  /** The API refused the last token: every request to the host forces a new one until one arrives. */
  private refused = false;

  constructor(
    private readonly getToken: GetToken,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** A token to send now. */
  current(): Promise<string> {
    if (this.pending !== undefined) return this.pending;
    if (this.token !== undefined && (this.expiresAt === undefined || this.expiresAt - EXPIRY_MARGIN_MS > this.now())) return Promise.resolve(this.token);
    return this.ask(this.token !== undefined);
  }

  /** A new token, after the API refused the current one. */
  refresh(): Promise<string> {
    if (this.pending !== undefined) return this.pending;
    // The refused token is never sent again, even when the host fails to give a new one.
    this.token = undefined;
    this.expiresAt = undefined;
    this.refused = true;
    return this.ask(true);
  }

  private ask(forceRefresh: boolean): Promise<string> {
    const request = (async () => {
      // Yield first: a host function that throws at once must still end AFTER `pending` is set below, or the failed request
      // would stay pending for good.
      await Promise.resolve();
      try {
        const token = (await this.getToken({ forceRefresh: forceRefresh || this.refused })).trim();
        if (token === '') throw new TypeError('The host returned an empty customer token');
        this.refused = false;
        this.token = token;
        this.expiresAt = expiryOf(token);
        return token;
      } finally {
        this.pending = undefined;
      }
    })();
    this.pending = request;
    return request;
  }
}
