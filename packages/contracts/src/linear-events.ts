import { z } from 'zod';

const uuid = z.uuid();
/** A Linear id (Linear uses UUIDs): a bound that refuses any text, so nothing else can ride in the audit trail under `workspaceId`. */
const linearId = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

/** ADR-0124 §3: what a comment written in Linear becomes in the ticket. */
const commentMode = z.enum(['INTERNAL_NOTE', 'PUBLIC_REPLY']);
/** A product's link (ADR-0124 §1, §3, §4): its team and project by id, the comment mode and the two content switches. Never a name, never a status table. */
const productLinkFacts = {
  linkId: uuid,
  productId: uuid,
  workspaceId: linearId,
  linearTeamId: linearId,
  linearProjectId: linearId.nullable(),
  commentMode,
  publicMessages: z.boolean(),
  internalNotes: z.boolean(),
};

/**
 * Payload contract of the Linear context's events (outbox, ADR-0021, ADR-0124 §1, §2, §4). The connection, the workspace and a product's link by id, why a
 * connection ended, and the switches of a link: never a token, a code, a name of the workspace, a team or a project, or anybody's address.
 */
export const linearEventSchemas = {
  /** An administrator connected the organization's Linear workspace (the administrator is the envelope's actor). */
  'linear.connected': z.strictObject({ connectionId: uuid, workspaceId: linearId }),
  /** The connection was removed and its tokens forgotten: by an administrator, or replaced by a new connection. */
  'linear.disconnected': z.strictObject({ connectionId: uuid, workspaceId: linearId, reason: z.enum(['BY_ADMIN', 'REPLACED']) }),
  /** Linear refused the refresh token (`invalid_grant`): the connection stays, revoked, until an administrator connects again. */
  'linear.connection-revoked': z.strictObject({ connectionId: uuid, workspaceId: linearId }),
  /** A product administrator linked the product to a team of the workspace (ADR-0124 §1). */
  'linear.product-linked': z.strictObject(productLinkFacts),
  /** The team, project, comment mode, content switches or status tables of the link changed; the payload is the link as it is now. */
  'linear.product-link-changed': z.strictObject(productLinkFacts),
  /** The product was unlinked: its new tickets create no issue. */
  'linear.product-unlinked': z.strictObject({ linkId: uuid, productId: uuid, linearTeamId: linearId }),
  /**
   * ADR-0124 §2: the ticket's issue exists in Linear, in the team of the product's link, created for a new ticket or asked for by an agent (the envelope's
   * actor). Ids only: never the identifier, the address, the title or anything of the ticket's text.
   */
  'linear.issue-created': z.strictObject({ ticketIssueId: uuid, ticketId: uuid, productId: uuid, workspaceId: linearId, linearTeamId: linearId, linearIssueId: linearId }),
  /**
   * ADR-0124 §8: the ticket moved to another product, so the sync with its issue ended (the link is kept, detached). Recorded by the SYSTEM. Ids only: never
   * the identifier, the address, nor the product the ticket moved to.
   */
  'linear.issue-detached': z.strictObject({ ticketIssueId: uuid, ticketId: uuid, productId: uuid, workspaceId: linearId, linearIssueId: linearId }),
  /**
   * ADR-0124 §4, §5: a message of the ticket is a comment of its issue now, posted once by the app in its author's name: a public message or an internal note
   * (`visibility`). Ids only: never the comment's text, its author's name or its address.
   */
  'linear.comment-posted': z.strictObject({
    commentLinkId: uuid,
    ticketId: uuid,
    productId: uuid,
    messageId: uuid,
    visibility: z.enum(['PUBLIC', 'INTERNAL']),
    linearIssueId: linearId,
    linearCommentId: linearId,
  }),
  /**
   * ADR-0124 §3, §5: a comment written in Linear on the ticket's issue entered the ticket once, as the message `messageId` of the agent its author was mapped to
   * (the envelope's actor): an internal note (`NOTE`), a public reply through `ReplyToCustomer` (`REPLY`, its undo window open), or a note because the reply was
   * refused to that agent (`NOTE_REPLY_REFUSED`). Ids only: never the comment's text, its author's name or address.
   */
  'linear.comment-imported': z.strictObject({
    commentLinkId: uuid,
    ticketId: uuid,
    productId: uuid,
    messageId: uuid,
    visibility: z.enum(['PUBLIC', 'INTERNAL']),
    linearIssueId: linearId,
    linearCommentId: linearId,
    reason: z.enum(['NOTE', 'REPLY', 'NOTE_REPLY_REFUSED']),
  }),
  /**
   * ADR-0124 §3: a comment written in Linear on the ticket's issue did not enter the ticket (golden rule 3): its author maps to no active agent of the
   * organization by e-mail (`AUTHOR_UNMAPPED`), or the agent may not add a note to the ticket (`NOT_ALLOWED`). Tasuke answers it once with a notice on the
   * issue, `noticeCommentId`. Ids only: never the comment's text, its author's name or address.
   */
  'linear.comment-refused': z.strictObject({
    refusalId: uuid,
    ticketId: uuid,
    productId: uuid,
    linearIssueId: linearId,
    linearCommentId: linearId,
    noticeCommentId: linearId,
    reason: z.enum(['AUTHOR_UNMAPPED', 'NOT_ALLOWED']),
  }),
} as const;
export type LinearEventType = keyof typeof linearEventSchemas;
