/** An ACTIVE organization as the API's public lookup gives it (`GET /v1/tenants/by-slug/{slug}`, S9). */
export interface FoundOrganization {
  readonly slug: string;
  readonly name: string;
}

/**
 * Why the API could not answer, in a few constant words (F83b): `timeout` (the lookup's own time limit, or an abort), `network` (no usable answer), `status:<n>` (an error
 * status of the API) or the name of anything else. Never the slug, a URL or the message of the error: a log line may carry it.
 */
export type OrganizationLookupCause = string;

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** The cause of a failed lookup. Recognized by name and shape, so this file stays free of the SDK (its errors are `TasukeNetworkError` and `TasukeApiError`). */
export function lookupCauseOf(error: unknown): OrganizationLookupCause {
  if (!(error instanceof Error)) return 'unknown';
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timeout';
  if (error.name === 'TasukeNetworkError') return 'network';
  const status = (error as { status?: unknown }).status;
  if (error.name === 'TasukeApiError' && typeof status === 'number' && Number.isInteger(status)) return `status:${status}`;
  return IDENTIFIER.test(error.name) ? error.name : 'unknown';
}

/** The API could not say whether the organization exists (unreachable, a 5xx, a timeout). The panel fails closed: a 503, never «not found». */
export class OrganizationUnavailableError extends Error {
  /** Safe to log (see `OrganizationLookupCause`). */
  override readonly cause: OrganizationLookupCause;

  constructor(cause: OrganizationLookupCause) {
    super('The organization lookup is unavailable');
    this.name = 'OrganizationUnavailableError';
    this.cause = cause;
  }
}

export interface OrganizationLookupOptions {
  /** Asks the API: the organization, or `undefined` when there is none (its 404). Anything thrown means the API could not answer. */
  readonly find: (slug: string) => Promise<FoundOrganization | undefined>;
  /** Epoch milliseconds. */
  readonly now: () => number;
  readonly maxEntries?: number;
  readonly foundTtlMs?: number;
  readonly notFoundTtlMs?: number;
}

/** A found organization is kept 60 s (the API's own `max-age`), a slug nobody has 10 s (a new organization shows up soon), at most 1000 slugs per process. */
const DEFAULTS = { maxEntries: 1000, foundTtlMs: 60_000, notFoundTtlMs: 10_000 } as const;

/**
 * The BFF's lookup of the organization of a subdomain (S9): an in-process cache bounded in size (least recently used slug forgotten first), so a page load does not ask the API
 * on every request and a flood of random subdomains cannot grow the process. Concurrent lookups of one slug share one call. An API that cannot answer is never cached and throws
 * `OrganizationUnavailableError`.
 */
export function createOrganizationLookup(options: OrganizationLookupOptions): (slug: string) => Promise<FoundOrganization | undefined> {
  const { maxEntries, foundTtlMs, notFoundTtlMs } = { ...DEFAULTS, ...options };
  const entries = new Map<string, { readonly organization: FoundOrganization | undefined; readonly expiresAt: number }>();
  const inFlight = new Map<string, Promise<FoundOrganization | undefined>>();

  const remember = (slug: string, organization: FoundOrganization | undefined): void => {
    entries.delete(slug);
    entries.set(slug, { organization, expiresAt: options.now() + (organization === undefined ? notFoundTtlMs : foundTtlMs) });
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  };

  return async (slug) => {
    const cached = entries.get(slug);
    if (cached !== undefined && cached.expiresAt > options.now()) {
      entries.delete(slug); // used again: it becomes the most recent
      entries.set(slug, cached);
      return cached.organization;
    }
    const pending = inFlight.get(slug);
    if (pending !== undefined) return pending;
    const asking = (async () => {
      let organization: FoundOrganization | undefined;
      try {
        organization = await options.find(slug);
      } catch (error) {
        throw new OrganizationUnavailableError(lookupCauseOf(error));
      }
      remember(slug, organization);
      return organization;
    })();
    inFlight.set(slug, asking);
    try {
      return await asking;
    } finally {
      inFlight.delete(slug);
    }
  };
}
