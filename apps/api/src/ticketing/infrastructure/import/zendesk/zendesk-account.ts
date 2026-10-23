import type { Clock } from '../../../../shared/kernel/clock.js';
import type { ZendeskConnectionTestOutcome } from '../../../domain/zendesk-import-connection.js';
import type { ZendeskAccount, ZendeskCredentials } from '../../../application/ports/zendesk-account.js';
import { ZendeskClient } from './zendesk.client.js';
import type { ZendeskFailure } from './zendesk.client.js';

export interface ZendeskClientAccountDeps {
  readonly clock: Clock;
  readonly fetchImpl?: typeof fetch;
  /** Waits that long (the backoff of a transient fault); tests move a fake clock instead. */
  readonly sleep?: (ms: number) => Promise<void>;
}

/** What a failed read means for the connection. A 403 counts as refused credentials (API token access off, or a token without the rights). */
function failureOf(failure: ZendeskFailure): Exclude<ZendeskConnectionTestOutcome, 'OK' | 'NOT_ADMIN'> {
  switch (failure.kind) {
    case 'UNAUTHORIZED':
    case 'FORBIDDEN':
      return 'UNAUTHORIZED';
    case 'NOT_FOUND':
      return 'NOT_FOUND';
    case 'UNAVAILABLE':
      return 'UNAVAILABLE';
    case 'REJECTED':
    case 'MALFORMED':
    case 'TOO_LARGE':
      return 'UNEXPECTED_RESPONSE';
  }
}

/**
 * `ZendeskAccount` over the importer's `ZendeskClient` (ADR-0079 §2), one client per call with the connection's own request budget. A rate limit is
 * answered at once as UNAVAILABLE (`waitOutRateLimits: false`): a request of the panel never waits minutes for Zendesk. Nothing is logged here; the
 * credentials only go to `https://<subdomain>.zendesk.com`.
 *
 * Unverified (ADR-0079 «Verificación pendiente»): that `users/me` answers the token user's `role` (`admin` for a Zendesk administrator) and an anonymous user
 * (`id: null`) for credentials it did not authenticate.
 */
export class ZendeskClientAccount implements ZendeskAccount {
  constructor(private readonly deps: ZendeskClientAccountDeps) {}

  async test(credentials: ZendeskCredentials): Promise<ZendeskConnectionTestOutcome> {
    const me = await this.clientFor(credentials).me();
    if (me.isErr()) return failureOf(me.unwrapErr());
    const user = me.unwrap();
    if (user.id === null || user.id === undefined) return 'UNAUTHORIZED';
    return user.role === 'admin' ? 'OK' : 'NOT_ADMIN';
  }

  private clientFor(credentials: ZendeskCredentials): ZendeskClient {
    return new ZendeskClient(
      { subdomain: credentials.subdomain, email: credentials.email, apiToken: credentials.apiToken, requestsPerMinute: credentials.requestsPerMinute },
      { clock: this.deps.clock, waitOutRateLimits: false, ...(this.deps.fetchImpl === undefined ? {} : { fetchImpl: this.deps.fetchImpl }), ...(this.deps.sleep === undefined ? {} : { sleep: this.deps.sleep }) },
    );
  }
}
