import type { ZendeskConnectionTestOutcome } from '../../domain/zendesk-import-connection.js';

/** How to reach one Zendesk account: the plaintext token exists only for the call, unsealed by the use case, and never kept or logged. */
export interface ZendeskCredentials {
  readonly subdomain: string;
  readonly email: string;
  readonly apiToken: string;
  readonly requestsPerMinute: number;
}

/** The organization's Zendesk account as the connection sees it (ADR-0079 §2): read-only calls that answer at once (a rate limit is UNAVAILABLE, never waited out). */
export interface ZendeskAccount {
  /** Whether the credentials work and belong to a Zendesk administrator (`OK`), or why not. */
  test(credentials: ZendeskCredentials): Promise<ZendeskConnectionTestOutcome>;
}
