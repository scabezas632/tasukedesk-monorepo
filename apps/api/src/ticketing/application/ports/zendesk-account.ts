import type { Result } from '../../../shared/kernel/result.js';
import type { ZendeskConnectionTestOutcome } from '../../domain/zendesk-import-connection.js';

/** How to reach one Zendesk account: the plaintext token exists only for the call, unsealed by the use case, and never kept or logged. */
export interface ZendeskCredentials {
  readonly subdomain: string;
  readonly email: string;
  readonly apiToken: string;
  readonly requestsPerMinute: number;
}

/** Why the account did not answer a read: a closed set, never a provider message. */
export type ZendeskAccountFailure = 'UNAUTHORIZED' | 'NOT_FOUND' | 'UNAVAILABLE' | 'UNEXPECTED_RESPONSE';

/** One brand, group or custom status of the account, for the mapping editor (ADR-0079 §3). The id as the mapping file writes it (digits). */
export interface ZendeskCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly active?: boolean;
  /** Custom statuses only: the Zendesk category (`new`, `open`, `pending`, `hold`, `solved`) when Zendesk says it. */
  readonly category?: string;
}

export interface ZendeskAccountCatalog {
  readonly brands: readonly ZendeskCatalogEntry[];
  readonly groups: readonly ZendeskCatalogEntry[];
  readonly customStatuses: readonly ZendeskCatalogEntry[];
}

/** The organization's Zendesk account as the connection sees it (ADR-0079 §2-3): read-only calls that answer at once (a rate limit is UNAVAILABLE, never waited out). */
export interface ZendeskAccount {
  /** Whether the credentials work and belong to a Zendesk administrator (`OK`), or why not. */
  test(credentials: ZendeskCredentials): Promise<ZendeskConnectionTestOutcome>;
  catalog(credentials: ZendeskCredentials): Promise<Result<ZendeskAccountCatalog, ZendeskAccountFailure>>;
}
