import { z } from 'zod';

const mailboxId = z.uuid();
/** `null` for the organization's default mailbox, whose mail goes to triage (P8). */
const productId = z.uuid().nullable();

/**
 * Payload contract of the e-mail channel events (outbox, ADR-0021, ADR-0048). Strict on purpose: the address of a mailbox, its aliases and its token are
 * configuration or secrets the audit trail never keeps; ids and closed sets only.
 */
export const emailEventSchemas = {
  'email.mailbox-registered': z.strictObject({ mailboxId, productId }),
  /** Which settings changed, never their values. */
  'email.mailbox-updated': z.strictObject({ mailboxId, productId, fields: z.array(z.enum(['aliases', 'plusAddressing', 'mode'])).min(1) }),
  /** The mailbox consented (ADR-0048 §2): audited without the token. */
  'email.mailbox-connected': z.strictObject({ mailboxId, productId }),
  /** The provider revoked the token (a password change, a revoked grant) or an administrator disconnected it. */
  'email.mailbox-disconnected': z.strictObject({ mailboxId, productId, reason: z.enum(['REVOKED', 'BY_ADMIN']) }),
} as const;
