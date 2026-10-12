import type { TenantId } from '../../shared/kernel/tenant-id.js';

/**
 * The context the refresh token of a mailbox is sealed for (ADR-0046 §4, ADR-0048 §2): the organization and the mailbox. A sealed token copied to another
 * mailbox, or another organization, does not open.
 */
export const mailboxTokenContext = (tenantId: TenantId, mailboxId: string): string => `mailbox:${tenantId}:${mailboxId}:refresh-token`;

/** The context of the PKCE verifier of a connection attempt: the attempt it belongs to (its state digest). */
export const connectionVerifierContext = (stateHash: string): string => `mailbox-connection:${stateHash}:code-verifier`;

/** The one scope a mailbox grants (ADR-0048 §2): read, label and send in that mailbox only. */
export const GMAIL_MODIFY_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
