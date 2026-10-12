import { z } from 'zod';

const id = z.uuid();
/** A mailbox address as typed; the API normalizes it and refuses what is not a plain address (422 `INVALID_MAILBOX_DATA`). */
const address = z.string().trim().min(3).max(254);

/** ADR-0048 §2: registered, connected by the mailbox's own consent, disconnected when Google revokes the token or an administrator does. */
/** ACTIVE: Tasuke reads the mailbox and replies through it. READ_ONLY: it reads the same, and never sends anything to a customer (a shadow pilot). */
export const mailboxModeSchema = z.enum(['ACTIVE', 'READ_ONLY']).meta({ id: 'MailboxMode' });

export const mailboxStatusSchema = z.enum(['NOT_CONNECTED', 'CONNECTED', 'DISCONNECTED']).meta({ id: 'MailboxStatus' });

/** A support mailbox as its administrators read it (ADR-0048 §3): configuration and the state of its connection. Never the token. */
export const mailboxSchema = z
  .object({
    id,
    address: z.string(),
    aliases: z.array(z.string()),
    /** `null`: the organization's default mailbox, whose mail goes to triage (P8). */
    productId: id.nullable(),
    isDefault: z.boolean(),
    plusAddressing: z.boolean().meta({ description: 'Replies carry Reply-To: <mailbox>+<ticket number>@<domain> (ADR-0048 §8).' }),
    mode: mailboxModeSchema,
    status: mailboxStatusSchema,
    connectedAt: z.iso.datetime().nullable(),
    disconnectedAt: z.iso.datetime().nullable(),
    disconnectReason: z.enum(['REVOKED', 'BY_ADMIN']).nullable().meta({ description: 'REVOKED: Google revoked the grant (a password change): connect again.' }),
    lastSyncAt: z.iso.datetime().nullable().meta({ description: 'When its poller last read the mailbox through; null before the first read.' }),
  })
  .meta({ id: 'Mailbox' });
export type Mailbox = z.infer<typeof mailboxSchema>;

export const mailboxListSchema = z.object({ items: z.array(mailboxSchema) }).meta({ id: 'MailboxList' });
export type MailboxList = z.infer<typeof mailboxListSchema>;

export const registerMailboxRequestSchema = z
  .strictObject({
    address,
    aliases: z.array(address).max(10).optional(),
    productId: id.nullable().meta({ description: 'The product whose mail this is; null for the default mailbox of the organization (its mail goes to triage).' }),
    plusAddressing: z.boolean().optional().meta({ description: 'Default false.' }),
    mode: mailboxModeSchema.optional().meta({ description: 'Default ACTIVE.' }),
  })
  .meta({ id: 'RegisterMailboxRequest' });
export type RegisterMailboxRequest = z.infer<typeof registerMailboxRequestSchema>;

export const mailboxCreatedSchema = z.object({ id }).meta({ id: 'MailboxCreated' });
export type MailboxCreated = z.infer<typeof mailboxCreatedSchema>;

/** The settings of a mailbox that change; the address never does. */
export const updateMailboxRequestSchema = z
  .strictObject({ aliases: z.array(address).max(10), plusAddressing: z.boolean(), mode: mailboxModeSchema.optional().meta({ description: 'Unchanged when absent.' }) })
  .meta({ id: 'UpdateMailboxRequest' });
export type UpdateMailboxRequest = z.infer<typeof updateMailboxRequestSchema>;

/** Where the panel sends the browser to consent as the mailbox (Google's consent screen). Carries a state and a PKCE challenge, never a secret. */
export const mailboxAuthorizationSchema = z.object({ authorizationUrl: z.url(), expiresAt: z.iso.datetime() }).meta({ id: 'MailboxAuthorization' });
export type MailboxAuthorization = z.infer<typeof mailboxAuthorizationSchema>;

/** What Google sent back to the panel's callback page. */
export const completeMailboxConnectionRequestSchema = z.strictObject({ state: z.string().min(1).max(512), code: z.string().min(1).max(2048) }).meta({ id: 'CompleteMailboxConnectionRequest' });
export type CompleteMailboxConnectionRequest = z.infer<typeof completeMailboxConnectionRequestSchema>;

export const mailboxConnectedSchema = z.object({ mailboxId: id }).meta({ id: 'MailboxConnected' });
export type MailboxConnected = z.infer<typeof mailboxConnectedSchema>;
