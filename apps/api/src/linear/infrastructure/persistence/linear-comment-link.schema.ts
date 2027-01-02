import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const LINEAR_COMMENT_LINKS_COLLECTION = 'linear_comment_links';
/** ADR-0124 §4, §5: one Linear comment per message of an organization. */
export const LINEAR_COMMENT_LINK_MESSAGE_INDEX_KEY = { tenantId: 1, messageId: 1 } as const;
/** And one message per Linear comment: a comment Tasuke posted is never imported back as a message (T6). */
export const LINEAR_COMMENT_LINK_COMMENT_INDEX_KEY = { tenantId: 1, linearCommentId: 1 } as const;

/** ADR-0191 §7: what Tasuke posted on a ticket's issue is read, and forgotten, by the ticket. */
export const LINEAR_COMMENT_LINK_TICKET_INDEX_KEY = { tenantId: 1, ticketId: 1 } as const;

/**
 * The pair of a message and its Linear comment (ADR-0124 §4, §5). A new collection: no message document changes shape (staging has data). Tasuke's ids are
 * BSON UUIDs, Linear's text. Nothing of the message's text is kept: only ids.
 */
export interface LinearCommentLinkDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  ticketId: Binary;
  productId: Binary;
  messageId: Binary;
  visibility: string;
  origin: string;
  linearIssueId: string;
  linearCommentId: string;
  status: string;
  reservedAt: Date;
  postedAt: Date | null;
}

export const LinearCommentLinkSchema = new Schema<LinearCommentLinkDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    messageId: { type: Schema.Types.UUID, required: true },
    visibility: { type: String, required: true },
    origin: { type: String, required: true },
    linearIssueId: { type: String, required: true },
    linearCommentId: { type: String, required: true },
    status: { type: String, required: true },
    reservedAt: { type: Date, required: true },
    postedAt: { type: Date, default: null },
  },
  { collection: LINEAR_COMMENT_LINKS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// Read by the message (a message to post) and by the comment (a comment of Linear coming back, T6): each unique index serves one and settles two reservations.
LinearCommentLinkSchema.index(LINEAR_COMMENT_LINK_MESSAGE_INDEX_KEY, { unique: true, name: 'linear_comment_links_one_per_message' });
LinearCommentLinkSchema.index(LINEAR_COMMENT_LINK_COMMENT_INDEX_KEY, { unique: true, name: 'linear_comment_links_one_per_comment' });
LinearCommentLinkSchema.index(LINEAR_COMMENT_LINK_TICKET_INDEX_KEY, { name: 'linear_comment_links_by_ticket' });
