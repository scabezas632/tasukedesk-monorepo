import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** The link of one request, by the hash of its token. */
export interface FieldRequestLinkEntry {
  /** SHA-256 hex of the token: the store never sees the token itself. */
  readonly tokenHash: string;
  readonly requestId: string;
  readonly tenantId: TenantId;
  /** Until when the link works; the store may forget the entry after it, not at once. */
  readonly expiresAt: Date;
}

/**
 * ADR-0145 §9: which request of which organization the token of a link is of. It is asked before any organization is known (ADR-0030 §3), so it is kept outside the
 * organizations' data, with ids and an instant only. An entry opens nothing by itself: the request has to exist, and it does only once its e-mail left.
 */
export interface FieldRequestLinkStore {
  /** Written again for every attempt to send the e-mail: the last instant stays. */
  record(entry: FieldRequestLinkEntry): Promise<void>;
  /** `undefined` for a hash it does not have. It may answer one that expired: who asks looks at the instant. */
  find(tokenHash: string): Promise<FieldRequestLinkEntry | undefined>;
  /** ADR-0191 §4: the links of those requests stop working and are forgotten. */
  forget(requestIds: readonly string[]): Promise<void>;
}
