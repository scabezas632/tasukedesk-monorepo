import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const LINEAR_COMMENT_REFUSALS_COLLECTION = 'linear_comment_refusals';
/** ADR-0124 §3: a comment of Linear is refused once per organization. */
export const LINEAR_COMMENT_REFUSAL_COMMENT_INDEX_KEY = { tenantId: 1, linearCommentId: 1 } as const;
/** And Tasuke's notice of it is known by its id, so it is never imported nor refused when its webhook comes back. */
export const LINEAR_COMMENT_REFUSAL_NOTICE_INDEX_KEY = { tenantId: 1, noticeCommentId: 1 } as const;

/** ADR-0191 §7: the notices on a ticket's issue are read, and forgotten, by the ticket. */
export const LINEAR_COMMENT_REFUSAL_TICKET_INDEX_KEY = { tenantId: 1, ticketId: 1 } as const;

/** A comment of Linear that did not enter its ticket (ADR-0124 §3). A new collection; Tasuke's ids are BSON UUIDs, Linear's text. Only ids and a closed reason. */
export interface LinearCommentRefusalDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  ticketId: Binary;
  productId: Binary;
  linearIssueId: string;
  linearCommentId: string;
  noticeCommentId: string;
  reason: string;
  status: string;
  refusedAt: Date;
  postedAt: Date | null;
}

export const LinearCommentRefusalSchema = new Schema<LinearCommentRefusalDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    linearIssueId: { type: String, required: true },
    linearCommentId: { type: String, required: true },
    noticeCommentId: { type: String, required: true },
    reason: { type: String, required: true },
    status: { type: String, required: true },
    refusedAt: { type: Date, required: true },
    postedAt: { type: Date, default: null },
  },
  { collection: LINEAR_COMMENT_REFUSALS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// Read by the comment (a webhook of a refused comment, or of the notice): each unique index serves one and settles two runs refusing at once.
LinearCommentRefusalSchema.index(LINEAR_COMMENT_REFUSAL_COMMENT_INDEX_KEY, { unique: true, name: 'linear_comment_refusals_one_per_comment' });
LinearCommentRefusalSchema.index(LINEAR_COMMENT_REFUSAL_NOTICE_INDEX_KEY, { unique: true, name: 'linear_comment_refusals_one_per_notice' });
LinearCommentRefusalSchema.index(LINEAR_COMMENT_REFUSAL_TICKET_INDEX_KEY, { name: 'linear_comment_refusals_by_ticket' });
