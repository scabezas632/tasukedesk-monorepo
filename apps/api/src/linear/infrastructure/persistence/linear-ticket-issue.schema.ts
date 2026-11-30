import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const LINEAR_TICKET_ISSUES_COLLECTION = 'linear_ticket_issues';
/** ADR-0124 §2: one Linear issue per ticket of an organization. */
export const LINEAR_TICKET_ISSUE_INDEX_KEY = { tenantId: 1, ticketId: 1 } as const;
/** ADR-0124 §3: a comment of Linear names its issue; the ticket is found by it. Not unique: the ids are Tasuke's own UUID v4s, unique by construction. */
export const LINEAR_TICKET_ISSUE_BY_ISSUE_INDEX_KEY = { tenantId: 1, linearIssueId: 1 } as const;

/**
 * The Linear issue of a ticket (ADR-0124 §2). A new collection: no ticket document changes shape (staging has data). Tasuke's ids are BSON UUIDs, Linear's
 * text. Nothing of the ticket's text is kept: only ids, the issue's identifier and its address.
 */
export interface LinearTicketIssueDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  ticketId: Binary;
  productId: Binary;
  workspaceId: string;
  teamId: string;
  projectId: string | null;
  linearIssueId: string;
  identifier: string | null;
  url: string | null;
  status: string;
  requestedAt: Date;
  requestedBy: Binary | null;
  createdAt: Date | null;
  /** ADR-0124 §8: when the sync ended (the ticket moved). Absent from links stored before it existed, which read as `null`: no migration. */
  detachedAt?: Date | null;
}

export const LinearTicketIssueSchema = new Schema<LinearTicketIssueDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    workspaceId: { type: String, required: true },
    teamId: { type: String, required: true },
    projectId: { type: String, default: null },
    linearIssueId: { type: String, required: true },
    identifier: { type: String, default: null },
    url: { type: String, default: null },
    status: { type: String, required: true },
    requestedAt: { type: Date, required: true },
    requestedBy: { type: Schema.Types.UUID, default: null },
    createdAt: { type: Date, default: null },
    detachedAt: { type: Date, default: null },
  },
  { collection: LINEAR_TICKET_ISSUES_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// A ticket's issue is read by its ticket: the unique index serves it and settles two reservations at once (no second issue).
LinearTicketIssueSchema.index(LINEAR_TICKET_ISSUE_INDEX_KEY, { unique: true, name: 'linear_ticket_issues_one_per_ticket' });
// A comment of Linear coming back (T6) reads the issue by its Linear id. A new index on a new collection: built at boot like the one above, no migration.
LinearTicketIssueSchema.index(LINEAR_TICKET_ISSUE_BY_ISSUE_INDEX_KEY, { name: 'linear_ticket_issues_by_issue' });
