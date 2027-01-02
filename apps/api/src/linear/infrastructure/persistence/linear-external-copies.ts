import { z } from 'zod';
import type { CopyRemoval, ExternalCopySource, FoundCopy, TextsWanted } from '../../../privacy/application/ports/external-copies.js';
import type { ExternalTrace } from '../../../privacy/domain/external-removal.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { MessageRepository } from '../../../ticketing/domain/message.repository.js';
import type { TicketRepository } from '../../../ticketing/domain/ticket.repository.js';
import { MessageVisibility } from '../../../ticketing/domain/ticket-vocabulary.js';
import type { RemoveLinearCopy } from '../../application/remove-linear-copy.js';
import type { LinearCommentLinkRepository } from '../../domain/linear-comment-link.repository.js';
import type { LinearTicketIssueDoc } from './linear-ticket-issue.schema.js';

const traceSchema = z.strictObject({
  ticketId: z.string().min(1),
  issueId: z.string().min(1),
  workspaceId: z.string().min(1),
  number: z.string().optional(),
  created: z.literal('YES').optional(),
  commentIds: z.array(z.string().min(1)).optional(),
});

export interface LinearExternalCopiesDeps {
  readonly issues: TenantScopedCollection<LinearTicketIssueDoc>;
  readonly commentLinks: Pick<LinearCommentLinkRepository, 'ofMessages'>;
  readonly messages: Pick<MessageRepository, 'findByTicket'>;
  readonly tickets: Pick<TicketRepository, 'findById'>;
  readonly remove: Pick<RemoveLinearCopy, 'execute'>;
}

const PROJECTION = { ticketId: 1, identifier: 1, url: 1, linearIssueId: 1, workspaceId: 1 };

/**
 * The issues of Linear about some tickets (ADR-0191 §7), whatever their status: one that is detached is still there, and Linear may have a pending one that
 * Tasuke never knew was created, found by the id Tasuke chose for it. One removed already is not a copy any more. Served by the unique `tenantId + ticketId`
 * index.
 */
export class LinearExternalCopies implements ExternalCopySource {
  readonly destination = 'LINEAR';

  constructor(private readonly deps: LinearExternalCopiesDeps) {}

  async copiesOf(ticketIds: readonly string[]): Promise<readonly FoundCopy[]> {
    const found: FoundCopy[] = [];
    for (const { ticketId, identifier, url, linearIssueId, workspaceId } of await this.issuesOf(ticketIds)) {
      const id = fromBinary(ticketId);
      // The number is read now: it is what stays in the title, and the ticket may be gone when it is asked for.
      const ticket = await this.deps.tickets.findById(id);
      const number = ticket.isSome() ? { number: ticket.unwrap().toSnapshot().number } : {};
      found.push({ ticketId: id, place: identifier ?? null, url: url ?? null, trace: { ticketId: id, issueId: linearIssueId, workspaceId, ...(typeof identifier === 'string' && { created: 'YES' }), ...number } });
    }
    return found;
  }

  /**
   * The comments Tasuke posted of those messages: the links are complete, so there is none when none is linked. The description may repeat the first public message too, and the rest
   * of it stays: an issue where that one goes is for a person as well, whoever asks.
   */
  async copiesOfTexts(texts: readonly TextsWanted[]): Promise<readonly FoundCopy[]> {
    const linked = await this.deps.commentLinks.ofMessages(texts.flatMap(({ messageIds }) => messageIds));
    const found: FoundCopy[] = [];
    for (const { ticketId, identifier, url, workspaceId } of await this.issuesOf(texts.map(({ ticketId }) => ticketId))) {
      const id = fromBinary(ticketId);
      const [first] = await this.deps.messages.findByTicket(id, { visibility: MessageVisibility.PUBLIC });
      if (first !== undefined && texts.some((one) => one.ticketId === id && one.messageIds.includes(first.id))) found.push({ ticketId: id, place: identifier ?? null, url: url ?? null, trace: null });
      const ofTicket = linked.filter((one) => one.ticketId === id);
      for (const issueId of new Set(ofTicket.map(({ linearIssueId }) => linearIssueId))) {
        const commentIds = ofTicket.filter((one) => one.linearIssueId === issueId).map(({ linearCommentId }) => linearCommentId);
        found.push({ ticketId: id, place: identifier ?? null, url: url ?? null, trace: { ticketId: id, issueId, workspaceId, created: 'YES', commentIds } });
      }
    }
    return found;
  }

  remove(trace: ExternalTrace, { deleteIssue }: { readonly deleteIssue: boolean }): Promise<CopyRemoval> {
    const parsed = traceSchema.safeParse(trace);
    if (!parsed.success) return Promise.reject(new Error('A trace of Linear that Tasuke did not write'));
    return this.deps.remove.execute({ tenantId: this.deps.issues.tenantId(), trace: parsed.data, deleteIssue });
  }

  private issuesOf(ticketIds: readonly string[]): Promise<LinearTicketIssueDoc[]> {
    return this.deps.issues.driver.find({ ticketId: { $in: ticketIds.map(toBinary) }, status: { $ne: 'REMOVED' } }, { projection: PROJECTION });
  }
}
