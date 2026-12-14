import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** ADR-0145 §9: how long the link of a request works, as the survey's (ADR-0086 §3). */
export const FIELD_REQUEST_LINK_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/** ADR-0145 §5: the link to the page where the customer completes the missing fields, made when the e-mail that carries it is sent. It is never logged, and only a hash of its token is stored. */
export interface FieldRequestLink {
  /** `false` when the installation has no sealing key to make it with. */
  readonly canIssue: boolean;
  /** The same link every time for one request, so an e-mail that is tried again does not leave with another one. */
  linkFor(input: { readonly requestId: string; readonly tenantId: TenantId; readonly expiresAt: Date }): Promise<string>;
}
