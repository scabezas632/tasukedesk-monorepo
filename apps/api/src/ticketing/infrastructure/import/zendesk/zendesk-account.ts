import type { Clock } from '../../../../shared/kernel/clock.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { ZendeskConnectionTestOutcome } from '../../../domain/zendesk-import-connection.js';
import type { ZendeskAccount, ZendeskAccountCatalog, ZendeskAccountFailure, ZendeskCatalogEntry, ZendeskCredentials } from '../../../application/ports/zendesk-account.js';
import { ZendeskClient } from './zendesk.client.js';
import type { ZendeskFailure } from './zendesk.client.js';

export interface ZendeskClientAccountDeps {
  readonly clock: Clock;
  readonly fetchImpl?: typeof fetch;
  /** Waits that long (the backoff of a transient fault); tests move a fake clock instead. */
  readonly sleep?: (ms: number) => Promise<void>;
}

/** What a failed read means for the connection. A 403 counts as refused credentials (API token access off, or a token without the rights). */
function failureOf(failure: ZendeskFailure): ZendeskAccountFailure {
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

const filled = (text: string | null | undefined): string | undefined => (text === null || text === undefined || text.trim() === '' ? undefined : text);

/** The name of a custom status: its agent label, else its name; empty when it has neither. */
const labelOf = (status: { readonly agent_label?: string | null | undefined; readonly name?: string | null | undefined }): string => filled(status.agent_label) ?? filled(status.name) ?? '';

/**
 * `ZendeskAccount` over the importer's `ZendeskClient` (ADR-0079 §2-3), one client per call with the connection's own request budget. A rate limit is
 * answered at once as UNAVAILABLE (`waitOutRateLimits: false`): a request of the panel never waits minutes for Zendesk. Nothing is logged here; the
 * credentials only go to `https://<subdomain>.zendesk.com`.
 *
 * Unverified (ADR-0079 «Verificación pendiente»): that `users/me` answers the token user's `role` (`admin` for a Zendesk administrator) and an anonymous user
 * (`id: null`) for credentials it did not authenticate; that brands and groups take cursor pagination (`page[size]`) and custom statuses come whole.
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

  async catalog(credentials: ZendeskCredentials): Promise<Result<ZendeskAccountCatalog, ZendeskAccountFailure>> {
    const client = this.clientFor(credentials);
    const brands = await client.brands();
    if (brands.isErr()) return Err(failureOf(brands.unwrapErr()));
    const groups = await client.groups();
    if (groups.isErr()) return Err(failureOf(groups.unwrapErr()));
    const statuses = await client.customStatuses();
    if (statuses.isErr()) return Err(failureOf(statuses.unwrapErr()));
    // A custom status is named by its agent label, else its name (an empty or blank label is none); one with neither is refused as an unexpected answer,
    // as a brand or group without a name.
    if (statuses.unwrap().some((status) => labelOf(status) === '')) return Err('UNEXPECTED_RESPONSE');
    return Ok({
      brands: brands.unwrap().map((brand): ZendeskCatalogEntry => ({ id: brand.id, name: brand.name, ...(typeof brand.active === 'boolean' ? { active: brand.active } : {}) })),
      groups: groups.unwrap().map((group): ZendeskCatalogEntry => ({ id: group.id, name: group.name, active: group.deleted !== true })),
      customStatuses: statuses.unwrap().map(
        (status): ZendeskCatalogEntry => ({
          id: status.id,
          name: labelOf(status),
          ...(typeof status.active === 'boolean' ? { active: status.active } : {}),
          ...(typeof status.status_category === 'string' ? { category: status.status_category } : {}),
        }),
      ),
    });
  }

  private clientFor(credentials: ZendeskCredentials): ZendeskClient {
    return new ZendeskClient(
      { subdomain: credentials.subdomain, email: credentials.email, apiToken: credentials.apiToken, requestsPerMinute: credentials.requestsPerMinute },
      { clock: this.deps.clock, waitOutRateLimits: false, ...(this.deps.fetchImpl === undefined ? {} : { fetchImpl: this.deps.fetchImpl }), ...(this.deps.sleep === undefined ? {} : { sleep: this.deps.sleep }) },
    );
  }
}
